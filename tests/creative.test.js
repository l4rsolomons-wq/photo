'use strict';
/* Creative Studio geometry and data (no DOM needed). */
var fs = require('fs'), path = require('path'), vm = require('vm');
var sandbox = { window: {}, document: undefined, Path2D: undefined };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'creative.js'), 'utf8'), sandbox);
var PC = sandbox.window.PhotoCreative || sandbox.PhotoCreative;
var passed = 0, failed = 0;
function check(name, ok) { if (ok) passed++; else { failed++; console.log('FAIL: ' + name); } }
var near = function (a, b) { return Math.abs(a - b) < 1e-6; };

check('8 fonts, all system stacks (no downloads)', PC.FONTS.length === 8 && PC.FONTS.every(function (f) { return !/url\(|https?:/.test(f.stack); }));
check('text presets', ['Basic', 'Bold title', 'Elegant', 'Modern', 'Vintage', 'Neon', 'Shadowed', 'Outline'].every(function (n) {
  return PC.TEXT_PRESETS.some(function (p) { return p.name === n; });
}));
check('8 sticker categories, none empty', PC.CATEGORIES.length === 8 && PC.CATEGORIES.every(function (c) {
  return PC.STICKERS.some(function (s) { return s.cat === c[0]; });
}));
check('sticker ids unique', new Set(PC.STICKERS.map(function (s) { return s.id; })).size === PC.STICKERS.length);
check('sticker SVG is self-contained', PC.STICKERS.every(function (s) {
  var svg = PC.stickerSVG(s.id);
  return /^<svg/.test(svg) && !/href=|url\(http|<image/.test(svg);
}));

var list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
var order = function (l) { return l.map(function (x) { return x.id; }).join(''); };
check('forward', order(PC.reorder(list, 'a', 'up')) === 'bac');
check('backward', order(PC.reorder(list, 'c', 'down')) === 'acb');
check('to front', order(PC.reorder(list, 'a', 'front')) === 'bca');
check('to back', order(PC.reorder(list, 'c', 'back')) === 'cab');
check('no-op returns the same list', PC.reorder(list, 'c', 'up') === list && order(list) === 'abc');

PC.FRAME_STYLES.forEach(function (s) {
  var f = PC.frameDefaults(s.id);
  var g = PC.frameLayout(1600, 1000, f);
  check(s.id + ' frame surrounds the whole photo', g.W > 1600 && g.H > 1000 && g.w === 1600 && g.h === 1000);
  f.keepSize = true;
  var k = PC.frameLayout(1600, 1000, f);
  check(s.id + ' keep-size stays 1600×1000', k.W === 1600 && k.H === 1000 && k.x + k.w <= 1600 && k.y + k.h <= 1000);
  // the same proportions at preview and export size
  var small = PC.frameLayout(800, 500, PC.frameDefaults(s.id));
  check(s.id + ' scales with the picture', Math.abs(small.W * 2 - g.W) <= 3 && Math.abs(small.H * 2 - g.H) <= 3);
});
var c = PC.coverRect(2000, 1000, 500, 500);
check('cover crops without stretching', near(c.sw, c.sh) && near(c.sx, 500) && near(c.sy, 0));

check('layouts for 2, 3, 4 and 6 photos', [2, 3, 4, 6].every(function (n) { return PC.LAYOUTS.some(function (l) { return l.cells.length === n; }); }));
PC.LAYOUTS.forEach(function (lay) {
  var area = lay.cells.reduce(function (a, r) { return a + r[2] * r[3]; }, 0);
  check(lay.id + ' cells tile the whole collage', Math.abs(area - 1) < 0.002);
  var col = PC.newCollage(lay.id), size = PC.collageSize(col);
  var rects = PC.cellRects(col, size.w, size.h);
  check(lay.id + ' cells inside and apart', rects.length === lay.cells.length && rects.every(function (r, i) {
    if (r.x < 0 || r.y < 0 || r.x + r.w > size.w + 0.5 || r.y + r.h > size.h + 0.5 || r.w <= 0 || r.h <= 0) return false;
    return rects.every(function (o, j) { return i === j || r.x + r.w <= o.x + 0.5 || o.x + o.w <= r.x + 0.5 || r.y + r.h <= o.y + 0.5 || o.y + o.h <= r.y + 0.5; });
  }));
});
var cell = PC.newCell();
[[3000, 1000], [1000, 3000]].forEach(function (d) {
  [[1, 0, 0], [2.5, 1, 1], [6, 0.5, 0.5]].forEach(function (z) {
    cell.zoom = z[0]; cell.px = z[1]; cell.py = z[2];
    var r = { x: 0, y: 0, w: 400, h: 300 }, s = PC.cellSource(cell, d[0], d[1], r);
    check('cell photo keeps its shape and fills the cell', Math.abs(s.sw / s.sh - 4 / 3) < 1e-6 &&
      s.sx >= -1e-6 && s.sy >= -1e-6 && s.sx + s.sw <= d[0] + 1e-6 && s.sy + s.sh <= d[1] + 1e-6);
  });
});

var box = { cx: 100, cy: 100, w: 80, h: 20 };
var p = PC.toLocal(box, 90, 100, 130);
check('rotated hit test', Math.abs(p[0] - 30) < 1e-6 && Math.abs(p[1]) < 1e-6);

console.log(passed + '/' + (passed + failed) + ' creative checks passed');
if (failed) process.exit(1);
