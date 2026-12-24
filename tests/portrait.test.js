/* v2.0 headless tests: collections, subject selection, Background Studio,
   Silhouette Creator. Run with `node tests/portrait.test.js`. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['presets', 'collections', 'looks', 'engine', 'resize', 'matte', 'background', 'silhouette', 'scene'].forEach(n => {
  vm.runInThisContext(fs.readFileSync(path.join(root, 'js', n + '.js'), 'utf8'), { filename: n + '.js' });
});
const E = PhotoEngine, PP = PhotoPresets, M = PhotoMatte, BG = PhotoBackground, SL = PhotoSilhouette, SC = PhotoScene;
let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
}

/* a synthetic portrait: head and shoulders on a plain blue-grey wall, plus noise */
const SKIN = [198, 146, 120];
function inSubject(x, y, w, h) {
  const u = x / w, v = y / h;
  return Math.hypot((u - 0.5) / 0.17, (v - 0.34) / 0.2) <= 1 || (v > 0.52 && Math.abs(u - 0.5) < 0.28);
}
function portrait(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, sub = inSubject(x, y, w, h);
    const c = sub ? (y / h > 0.52 ? [120, 40, 48] : SKIN) : [120 + 40 * x / w, 140 + 30 * y / h, 170];
    for (let k = 0; k < 3; k++) data[i + k] = c[k] + (rnd() - 0.5) * 10;
    data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const identity = (w, h) => ({ srcW: w, srcH: h, w, h, scale: 1, toSource: (x, y) => [x, y], toContent: (x, y) => [x, y] });
function diff(a, b, where) {
  let s = 0, n = 0;
  for (let p = 0; p < a.width * a.height; p++) {
    if (where && !where(p)) continue;
    for (let c = 0; c < 3; c++) { s += Math.abs(a.data[p * 4 + c] - b.data[p * 4 + c]); n++; }
  }
  return n ? s / n : 0;
}
function iou(alpha, w, h) {
  let a = 0, b = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = inSubject(x + 0.5, y + 0.5, w, h), m = alpha[y * w + x] > 127;
    if (t && m) a++;
    if (t || m) b++;
  }
  return a / b;
}

/* ---- collections ---- */
const img = portrait(160, 200);
const added = PhotoCollections.PRESETS;
check('18 collection presets', added.length === 18, added.length);
check('library = 163', PP.PRESETS.length === 163, PP.PRESETS.length);
check('ids unique', new Set(PP.PRESETS.map(p => p.id)).size === PP.PRESETS.length);
['col-fineart', 'col-boudoir', 'col-skin'].forEach(c =>
  check('6 presets in ' + c, added.filter(p => p.category === c).length === 6));
const outs = [];
for (const p of added) {
  check('get ' + p.id, PP.get(p.id) === p);
  const out = E.render(img, p, 100, E.defaultParams(), {});
  check('changes photo: ' + p.id, diff(img, out) > 1.5, diff(img, out));
  check('strength 0 = original: ' + p.id, diff(img, E.render(img, p, 0, E.defaultParams(), {})) < 0.01);
  const half = diff(img, E.render(img, p, 50, E.defaultParams(), {}));
  check('half strength is between: ' + p.id, half > 0.5 && half < diff(img, out), half);
  outs.forEach(o => check('distinct: ' + p.id + ' / ' + o.id, diff(out, o.out) > 0.8, diff(out, o.out)));
  outs.push({ id: p.id, out });
  if (p.id !== 'art-mono') {
    // skin stays skin: red over green over blue, and not blown out
    const q = (Math.round(200 * 0.34) * 160 + 80) * 4, d = out.data;
    check('skin tone kept: ' + p.id, d[q] > d[q + 1] && d[q + 1] >= d[q + 2] - 4 && d[q] < 254 && d[q + 2] > 60,
      [d[q], d[q + 1], d[q + 2]].join());
  }
}

/* ---- subject selection ---- */
const W = 320, H = 400, photo = portrait(W, H), T = identity(W, H);
const keep = { id: 'k', m: 'keep', r: 10, pts: [[160, 110], [160, 380]] };
const keep2 = { id: 'k2', m: 'keep', r: 8, pts: [[110, 300], [210, 300]] };
const mask = M.segment(photo, [keep, keep2], 1, true);
const alpha = M.alphaFor(W, H, T, photo.data, mask, SC.edgeDefaults());
check('selection matches the subject', iou(alpha, W, H) > 0.93, iou(alpha, W, H));
check('no hint = nothing selected', !M.hasSeeds([]) && !M.hasSeeds([{ m: 'remove' }]) && M.hasSeeds([keep]));
const added1 = M.segment(photo, [keep, keep2, { id: 'a', m: 'add', r: 20, pts: [[40, 40]] }], 1, true);
check('add paints exactly', added1.data[40 * W + 40] === 255 && mask.data[40 * W + 40] === 0);
const erased = M.segment(photo, [keep, keep2, { id: 'e', m: 'erase', r: 20, pts: [[160, 300]] }], 1, true);
check('erase paints exactly', erased.data[300 * W + 160] === 0 && mask.data[300 * W + 160] === 255);
const grown = M.alphaFor(W, H, T, photo.data, mask, Object.assign(SC.edgeDefaults(), { shift: 30 }));
const shrunk = M.alphaFor(W, H, T, photo.data, mask, Object.assign(SC.edgeDefaults(), { shift: -30 }));
const sum = a => a.reduce((s, v) => s + v, 0);
check('shrink/grow', sum(shrunk) < sum(alpha) && sum(alpha) < sum(grown));
const feathered = M.alphaFor(W, H, T, photo.data, mask, Object.assign(SC.edgeDefaults(), { feather: 60 }));
const partial = a => a.reduce((s, v) => s + (v > 10 && v < 245 ? 1 : 0), 0);
check('feather widens the edge', partial(feathered) > partial(alpha) * 1.5, [partial(alpha), partial(feathered)].join());
const big = portrait(640, 800);
const bigMask = M.alphaFor(640, 800, { srcW: W, srcH: H, toSource: (x, y) => [x / 2, y / 2] }, big.data, mask, SC.edgeDefaults());
check('same selection at another size', iou(bigMask, 640, 800) > 0.93, iou(bigMask, 640, 800));

/* ---- Background Studio ---- */
const solid = p => alpha[p] === 255, out_ = p => alpha[p] === 0;
const bg = o => Object.assign(BG.defaults(), o);
check('default background is off', !BG.active(BG.defaults()));
const red = BG.apply(photo, alpha, bg({ mode: 'color', color: '#ff0000' }), null);
check('solid colour: background replaced', Math.abs(red.data[0] - 255) < 2 && red.data[1] < 2);
check('solid colour: subject untouched', diff(red, photo, solid) === 0);
const grad = BG.apply(photo, alpha, bg({ mode: 'gradient', color: '#000000', color2: '#ffffff', angle: 90 }), null);
check('gradient runs top to bottom', grad.data[0] < 10 && grad.data[((H - 1) * W) * 4] > 245);
for (const [k, v] of [['blur', 60], ['brightness', 40], ['contrast', 50], ['saturation', -80]]) {
  const o = BG.apply(photo, alpha, bg({ [k]: v }), null);
  check(k + ' changes the background', diff(o, photo, out_) > 0.5, diff(o, photo, out_));
  check(k + ' leaves the subject', diff(o, photo, solid) === 0);
}
const none = BG.apply(photo, alpha, bg({ mode: 'color', color: '#ff0000', opacity: 0 }), null);
check('opacity 0 keeps the old background', diff(none, photo, out_) < 1, diff(none, photo, out_));
const pic = { width: 50, height: 30, data: new Uint8ClampedArray(50 * 30 * 4).map((v, i) => [10, 200, 30, 255][i % 4]) };
const over = BG.apply(photo, alpha, bg({ mode: 'image' }), pic);
check('picture backdrop', Math.abs(over.data[1] - 200) < 3 && diff(over, photo, solid) === 0);
check('missing picture changes nothing', diff(BG.apply(photo, alpha, bg({ mode: 'image' }), null), photo) === 0);

/* ---- Silhouette Creator ---- */
const sils = [];
for (const id of Object.keys(SL.STYLES)) {
  const s = SL.choose(SL.defaults(), id);
  const o = SL.apply(photo, alpha, s);
  check('silhouette changes photo: ' + id, diff(o, photo) > 10, diff(o, photo));
  sils.forEach(p => check('silhouettes differ: ' + id + '/' + p.id, diff(o, p.o) > 2, diff(o, p.o)));
  sils.push({ id, o });
  const centre = (300 * W + 160) * 4;
  check('subject is dark: ' + id, (o.data[centre] + o.data[centre + 1] + o.data[centre + 2]) / 3 < 75, o.data[centre]);
}
check('six styles', sils.length === 6);
const classic = SL.choose(SL.defaults(), 'classic');
const ap = (o) => SL.apply(photo, alpha, Object.assign({}, classic, o));
const base = ap({});
let holes = 0;
for (let p = 0; p < W * H; p++) if (alpha[p] === 255 && base.data[p * 4] > 40) holes++;
check('classic silhouette has no holes', holes === 0, holes);
check('strength 0 keeps the subject', diff(ap({ strength: 0 }), photo, solid) < 0.01);
check('intensity 0 is off', !SL.active(Object.assign({}, classic, { intensity: 0 })));
check('darkness lightens', diff(ap({ darkness: 20 }), base, solid) > 20);
check('background brightness', diff(ap({ bg: 'photo', bgBright: 50 }), ap({ bg: 'photo' }), out_) > 20);
check('background contrast', diff(ap({ bg: 'photo', bgContrast: 60 }), ap({ bg: 'photo' }), out_) > 3);
const rim = ap({ rim: 90, rimColor: '#ff0000' });
check('rim light inside the outline only', diff(rim, base, solid) > 1 && diff(rim, base, out_) === 0);
check('rim light colour', diff(ap({ rim: 90, rimColor: '#0000ff' }), rim, solid) > 1);
check('rim width', diff(ap({ rim: 90, rimColor: '#ff0000', rimWidth: 90 }), rim, solid) > 1);
check('background colour', ap({ bg: 'color', color: '#00ff00' }).data[1] === 255);
check('background gradient', diff(ap({ bg: 'gradient', color: '#000000', color2: '#ffffff' }), base, out_) > 30);

/* ---- the shared scene ---- */
const scene = SC.empty();
check('empty scene is inactive', !SC.isActive(scene) && SC.render(photo, T, photo.data, scene, null, null) === photo);
scene.sil = SL.choose(scene.sil, 'classic');
check('styled but unselected is inactive', !SC.isActive(scene));
scene.strokes = [keep, keep2];
check('selected + styled is active', SC.isActive(scene));
const a1 = SC.render(photo, T, photo.data, scene, mask, null);
const a2 = SC.render(photo, T, photo.data, scene, mask, null, alpha);
check('a ready-made matte gives the same pixels', diff(a1, a2) === 0);
const cp = SC.copy(scene);
cp.sil.rim = 99; cp.strokes.push(keep);
check('snapshots are independent', scene.sil.rim === 0 && scene.strokes.length === 2);

console.log(failures ? failures + ' FAILURES' : 'all ' + count + ' portrait checks passed');
process.exit(failures ? 1 : 0);
