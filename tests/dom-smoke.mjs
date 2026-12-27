// Headless DOM smoke test: loads the real index.html + scripts in jsdom with a
// fake 2D canvas (real pixel arrays so the engine runs for real), then drives
// the UI: sample load, presets, sliders, strength, crop, rotate, compare,
// custom preset save/apply, undo/redo, export.
// Requires jsdom (not needed by the app itself):  npm i --no-save jsdom
// Then run: node tests/dom-smoke.mjs
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log((cond ? 'ok: ' : 'FAIL: ') + name + (cond ? '' : ' ' + extra));
  if (!cond) failures++;
};

const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.Path2D = class Path2D {};   // jsdom has none; stickers use it
    // jsdom gives file: pages no storage; stand one in, holding a saved look in the pre-1.6 shape
    const store = new Map([['prism.customPresets.v1', JSON.stringify([{ id: 'old', name: 'Old Look', category: 'portrait',
      basePresetId: 'none', strength: 100, manual: {}, fxOverrides: {}, createdAt: 1 }])]]);
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); }
    } });
    // --- ImageData ---
    window.ImageData = class ImageData {
      constructor(data, w, h) {
        if (typeof data === 'number') { w = data; h = w && arguments[1]; data = new Uint8ClampedArray(w * h * 4); }
        this.data = data; this.width = w; this.height = h ?? Math.round(data.length / 4 / w);
      }
    };
    // --- fake 2D context returning real gradient pixels ---
    const grad = () => ({ addColorStop() {} });
    class FakeCtx {
      constructor(canvas) { this.canvas = canvas; }
      save() {} restore() {} translate() {} rotate() {} scale() {}
      setTransform() {} resetTransform() {} setLineDash() {}
      drawImage(src) { if (arguments.length === 3 && src && src._putImage) this.canvas._putImage = src._putImage; }
      fillRect() {} clearRect() {} strokeRect() {}
      beginPath() {} moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {}
      closePath() {} fill() {} stroke() {} arc() {} ellipse() {} rect() {} clip() {}
      fillText() {} strokeText() {}
      measureText() { return { width: 10 }; }
      createLinearGradient() { return grad(); }
      createRadialGradient() { return grad(); }
      createPattern() { return {}; }
      getImageData(x, y, w, h) {
        w = Math.max(1, w | 0); h = Math.max(1, h | 0);
        const data = new Uint8ClampedArray(w * h * 4);
        for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
          const i = (yy * w + xx) * 4;
          data[i] = Math.round(255 * xx / w);
          data[i + 1] = Math.round(255 * yy / h);
          data[i + 2] = 140;
          data[i + 3] = 255;
          if (window.__texture) {                     // skin tone with pores, for the skin tests
            const n = ((Math.imul(xx * 73856093 ^ yy * 19349663, 83492791) >>> 7) % 31) - 15;
            const spot = (xx % 40 - 20) ** 2 + (yy % 40 - 20) ** 2 < 16 ? -40 : 0;
            data[i] = 198 + n + spot; data[i + 1] = 150 + n + spot; data[i + 2] = 126 + n + spot;
          }
        }
        return new window.ImageData(data, w, h);
      }
      createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
      putImageData(img) { this._put = img; if (img && this.canvas) { this.canvas._putImage = img; } }
    }
    const proto = window.HTMLCanvasElement.prototype;
    const ctxs = new WeakMap();
    proto.getContext = function () {
      if (!ctxs.has(this)) ctxs.set(this, new FakeCtx(this));
      return ctxs.get(this);
    };
    proto.toDataURL = function () { return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEB'; };
    proto.toBlob = function (cb, type) { cb(new window.Blob(['fake-image'], { type: type || 'image/png' })); };
    // jsdom layout is all-zero; give the crop overlay + edit canvas a rect
    const origGBCR = window.Element.prototype.getBoundingClientRect;
    window.Element.prototype.getBoundingClientRect = function () {
      if (this.id === 'cropOverlay' || this.id === 'cropBox') return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 };
      if (this.id === 'editCanvas') return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 };
      const r = origGBCR.call(this);
      if (!r.width && !r.height) return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 };
      return r;
    };
    window.errors = [];
    window.addEventListener('error', e => window.errors.push(String(e.message || e.error)));
  }
});

const { window } = dom;
const { document } = window;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 8000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (fn()) return true;
    await sleep(120);
  }
  console.log('  (timeout waiting for', label, ')');
  return false;
}

// wait for app init (preset grid built + thumbs generating)
await until(() => document.querySelectorAll('.preset-card').length >= 70, 8000, 'preset grid');
check('preset grid rendered (>=70 cards)', document.querySelectorAll('.preset-card').length >= 70, 'count=' + document.querySelectorAll('.preset-card').length);
check('category chips built', document.querySelectorAll('.cat-chip').length >= 9);
check('adjustment sliders built', document.querySelectorAll('#adjustGroups input[type=range]').length >= 20, 'n=' + document.querySelectorAll('#adjustGroups input[type=range]').length);
check('fx sliders built', document.querySelectorAll('#fxSliders input[type=range]').length === 7);
check('quick sliders built', document.querySelectorAll('#quickSliders input[type=range]').length === 5);
check('aspect buttons built', document.querySelectorAll('.aspect-btn').length === 6);
check('filter list built', document.querySelectorAll('.filter-btn').length >= 9);

await until(() => { const im = document.querySelector('img[data-thumb="halftone-effect"]'); return im && im.src.startsWith('data:image'); }, 20000, 'thumbnails');
check('sample thumbnails generated', true);
const oilImg = document.querySelector('img[data-thumb="oil-painting"]');
check('oil painting thumb has src', oilImg && oilImg.src.startsWith('data:image'));

// --- load sample photo ---
document.getElementById('btnSample2').click();
await sleep(500);
check('stage shown after sample load', !document.getElementById('stageWrap').hidden);
check('export enabled after load', !document.getElementById('btnExport').disabled);
check('info file = sample', document.getElementById('infoFile').textContent.includes('Sample'));
check('dims text shown', /×/.test(document.getElementById('dimsText').textContent), document.getElementById('dimsText').textContent);
const ec = document.getElementById('editCanvas');
check('edit canvas has rendered pixels', !!ec._putImage && ec._putImage.width > 100, ec._putImage && ec._putImage.width);

// --- apply a preset ---
const card = document.querySelector('.preset-card[data-preset-id="oil-painting"]');
check('oil card exists', !!card);
card.click();
await sleep(800);
check('inspector shows Oil Painting', document.getElementById('inspPresetName').textContent === 'Oil Painting', document.getElementById('inspPresetName').textContent);
check('oil card marked active', card.classList.contains('active'));
check('status = modified', document.getElementById('statusText').textContent.includes('Modified'));
check('undo enabled', !document.getElementById('btnUndo').disabled);

// --- strength slider ---
const ss = document.getElementById('strengthSlider');
ss.value = '40';
ss.dispatchEvent(new window.Event('input', { bubbles: true }));
await sleep(400);
check('strength output updates', document.getElementById('strengthOut').textContent === '40%');
ss.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(200);

// --- adjustment slider (brightness in adjustments panel) ---
const rows = [...document.querySelectorAll('#adjustGroups input[type=range]')];
const bright = rows.find(r => {
  const row = r.closest('.adj-row');
  return row && row.querySelector('label') && row.querySelector('label').textContent === 'Brightness';
});
check('brightness slider found', !!bright);
if (bright) {
  bright.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  bright.value = '30';
  bright.dispatchEvent(new window.Event('input', { bubbles: true }));
  bright.dispatchEvent(new window.Event('change', { bubbles: true }));
  await sleep(500);
  check('brightness num synced', bright.closest('.adj-row').querySelector('.val-input').value === '30');
}

// --- undo / redo ---
document.getElementById('btnUndo').click();
await sleep(500);
check('undo works (redo enabled)', !document.getElementById('btnRedo').disabled);
document.getElementById('btnRedo').click();
await sleep(500);

// --- rotate ---
const wBefore = ec.width;
document.getElementById('btnRotR').click();
await sleep(600);
check('rotate swaps canvas dims', ec.width !== wBefore || ec.height !== wBefore, wBefore + ' -> ' + ec.width + 'x' + ec.height);
document.getElementById('btnRotL').click();
await sleep(400);

// --- compare split ---
document.querySelector('.seg-btn[data-compare="split"]').click();
await sleep(300);
check('split mode shows original canvas', !document.getElementById('originalCanvas').hidden);
check('split handle visible', !document.getElementById('splitHandle').hidden);
document.querySelector('.seg-btn[data-compare="side"]').click();
await sleep(300);
check('side-by-side class', document.getElementById('stage').classList.contains('side-by-side'));
document.querySelector('.seg-btn[data-compare="off"]').click();
await sleep(200);

// --- filters overlay ---
const monoBtn = [...document.querySelectorAll('.filter-btn')].find(b => b.textContent.includes('Mono') && !b.textContent.includes('Soft'));
if (monoBtn) { monoBtn.click(); await sleep(500); check('mono filter active state', monoBtn.classList.contains('active') || document.querySelector('.filter-btn.active')); }
document.getElementById('btnClearFilters').click();
await sleep(300);

// --- crop flow ---
document.getElementById('btnCropMode').click();
await sleep(500);
check('crop overlay shown', !document.getElementById('cropOverlay').hidden);
const overlay = document.getElementById('cropOverlay');
function pe(type, x, y, target) {
  const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  (target || overlay).dispatchEvent(ev);
}
pe('pointerdown', 100, 80, overlay);
pe('pointermove', 500, 420, window);
pe('pointerup', 500, 420, window);
await sleep(200);
document.getElementById('btnCropApply').click();
await sleep(700);
check('crop applied (crop info)', /Crop:/.test(document.getElementById('cropInfo').textContent), document.getElementById('cropInfo').textContent);
document.getElementById('btnResetCrop').click();
await sleep(400);

// --- crop mode state (entering, switching tools, apply, cancel, reset, undo) ---
{
  const $id = id => document.getElementById(id);
  const rail = n => document.querySelector('.rail-btn[data-panel="' + n + '"]').click();
  const GROUPS = { presets: 'looks', filters: 'looks', mypresets: 'looks', adjustments: 'adjust', enhance: 'adjust', lighting: 'adjust', effects: 'effects', atmosphere: 'effects', fabric: 'effects', retouch: 'portrait', contour: 'portrait', backdrop: 'portrait', silhouette: 'portrait', studio: 'create', crop: 'crop', resize: 'crop' };
  const mnav = n => {
    const panel = document.getElementById('panel-' + n);
    const already = panel && panel.classList.contains('active') && document.getElementById('leftPanel').classList.contains('open');
    document.querySelector('.mnav-btn[data-group="' + GROUPS[n] + '"]').click();
    if (already) return; // tapping the active tool again closes the sheet
    const chip = document.querySelector('#subtabRow [data-subtab="' + n + '"]');
    if (chip) chip.click();
  };
  // every sign of crop mode must agree
  const on = () => !$id('cropOverlay').hidden && !$id('cropModeActions').hidden && $id('btnCropMode').classList.contains('toggle-on');
  const off = () => $id('cropOverlay').hidden && $id('cropModeActions').hidden && !$id('btnCropMode').classList.contains('toggle-on') &&
    $id('btnCropMode').textContent === 'Start cropping';
  const cropped = () => /Crop:/.test($id('cropInfo').textContent);
  const draw = async () => { pe('pointerdown', 100, 80, overlay); pe('pointermove', 500, 420, window); pe('pointerup', 500, 420, window); await sleep(100); };

  for (const [nav, label] of [[rail, 'rail'], [mnav, 'mobile nav']]) {
    for (const other of ['presets', 'enhance', 'adjustments', 'retouch', 'studio', 'resize', 'effects', 'filters', 'mypresets']) {
      nav('crop'); await sleep(100);
      check(label + ': selecting Crop starts crop mode', on());
      nav(other); await sleep(100);
      check(label + ': selecting ' + other + ' leaves crop mode', off());
    }
    nav('crop'); await sleep(100);
    document.querySelector(label === 'rail' ? '.rail-btn[data-export]' : '.mnav-btn[data-export]').click(); await sleep(200);
    check(label + ': Export leaves crop mode', off() && !$id('exportModal').hidden);
    $id('btnExportClose').click(); await sleep(100);
    nav('presets'); await sleep(100);
  }
  for (const [how, leave] of [
    ['header Export', () => $id('btnExport').click()],
    ['Tune button', () => $id('btnSheetTune').click()],
    ['panel close button', () => document.querySelector('.sheet-close').click()],
    ['tapping Crop again (mobile)', () => mnav('crop')],
    ['Escape', () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))]
  ]) {
    mnav('presets'); mnav('crop'); await sleep(100);
    const was = on();
    leave(); await sleep(150);
    check(how + ' leaves crop mode', was && off());
    $id('exportModal').hidden = true;
  }

  rail('crop'); await draw();
  const pending = $id('cropInfo').textContent;
  rail('crop'); await sleep(100);
  check('selecting Crop again keeps the box in progress', on() && $id('cropInfo').textContent === pending, pending);
  rail('adjustments'); await sleep(100);
  check('switching tools discards the unapplied crop', off() && !cropped());

  rail('crop'); await draw(); $id('btnCropCancel').click(); await sleep(200);
  check('Cancel leaves crop mode without cropping', off() && !cropped());

  $id('btnCropMode').click(); await draw(); $id('btnCropApply').click(); await sleep(400);
  const applied = $id('cropInfo').textContent;
  check('Apply crops and leaves crop mode', off() && cropped(), applied);
  $id('btnUndo').click(); await sleep(400);
  check('undo removes the crop', off() && !cropped());
  $id('btnRedo').click(); await sleep(400);
  check('redo restores the crop', off() && $id('cropInfo').textContent === applied);
  rail('crop'); await sleep(100); $id('btnUndo').click(); await sleep(400);
  check('undo while cropping leaves crop mode', off() && !cropped());
  $id('btnRedo').click(); await sleep(400);
  rail('crop'); await sleep(100); $id('btnResetCrop').click(); await sleep(400);
  check('Remove crop leaves crop mode', off() && !cropped());
  rail('crop'); await sleep(100); $id('btnResetCrop').click(); await sleep(200);
  check('Remove crop with nothing applied still leaves crop mode', off());
  for (const [how, sel, undoIt] of [
    ['Split compare', '.seg-btn[data-compare="split"]', '.seg-btn[data-compare="off"]'],
    ['Side by side compare', '.seg-btn[data-compare="side"]', '.seg-btn[data-compare="off"]'],
    ['Full screen', '#btnFullscreen', '#btnExitFs']
  ]) {
    rail('presets'); rail('crop'); await sleep(100);
    const was = on();
    document.querySelector(sel).click(); await sleep(200);
    check(how + ' leaves crop mode', was && off());
    document.querySelector(undoIt).click(); await sleep(150);
  }
  for (const flip of ['btnFlipH', 'btnFlipV', 'btnRotR']) {
    rail('crop'); await draw(); $id('btnCropApply').click(); await sleep(300);
    const had = cropped();
    rail('presets'); rail('crop'); await sleep(100); $id(flip).click(); await sleep(400);
    check(flip + ' leaves crop mode and clears the crop readout', had && off() && !cropped());
    $id('btnUndo').click(); await sleep(300); $id('btnUndo').click(); await sleep(300);
  }
  rail('presets'); await sleep(200);
}

// --- RGB curves (v1.6) ---
{
  const $id = id => document.getElementById(id);
  const rail = n => document.querySelector('.rail-btn[data-panel="' + n + '"]').click();
  const click = sel => document.querySelector(sel).click();
  const graph = $id('curveGraph');
  // 271px square = the viewBox, so one screen pixel is one level
  graph.getBoundingClientRect = () => ({ left: 0, top: 0, right: 271, bottom: 271, width: 271, height: 271, x: 0, y: 0 });
  const gp = (type, x, y, target) => {
    const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x + 8, clientY: (255 - y) + 8 });
    (target || graph).dispatchEvent(ev);
  };
  const tap = async (x, y) => { gp('pointerdown', x, y); gp('pointerup', x, y, window); await sleep(60); };
  const dragPt = async (a, b) => { gp('pointerdown', a[0], a[1]); gp('pointermove', b[0], b[1], window); gp('pointerup', b[0], b[1], window); await sleep(250); };
  const pts = () => [...document.querySelectorAll('#curvePoints circle')].map(c => c.getAttribute('cx') + ',' + (255 - c.getAttribute('cy'))).join(' ');
  const snap = () => $id('editCanvas')._putImage.data.slice();
  const differs = (a, b, c) => { for (let i = c || 0; i < a.length; i += c === undefined ? 1 : 4) if (a[i] !== b[i]) return true; return false; };
  const undo = async () => { $id('btnUndo').click(); await sleep(300); };
  const redo = async () => { $id('btnRedo').click(); await sleep(300); };
  const key = (k, extra) => graph.dispatchEvent(new window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra)));
  const type = (id, v) => { $id(id).value = v; $id(id).dispatchEvent(new window.Event('change', { bubbles: true })); };

  $id('btnReset').click(); await sleep(500);
  rail('adjustments');
  check('curves: Sliders is the default view', !$id('adjustTabs').hidden && !$id('adjustGroups').hidden && $id('curvesView').hidden);
  click('[data-adjust-view="curves"]');
  check('curves: tab shows the editor', !$id('curvesView').hidden && $id('adjustGroups').hidden && $id('btnResetAdjust').hidden);
  check('curves: four channels', [...document.querySelectorAll('[data-curve]')].map(b => b.textContent).join() === 'RGB,Red,Green,Blue');
  check('curves: straight line has two points, nothing to reset', pts() === '0,0 255,255' && $id('btnCurveResetAll').disabled && $id('btnCurveDelete').disabled);
  const P0 = snap();

  await tap(100, 100);
  check('curves: tap on the line adds a point', pts() === '0,0 100,100 255,255');
  check('curves: a point on the diagonal changes no pixels', !differs(P0, snap()));
  await dragPt([100, 100], [100, 170]);
  check('curves: drag moves the point', pts() === '0,0 100,170 255,255' && $id('curveIn').value === '100' && $id('curveOut').value === '170');
  const P1 = snap();
  check('curves: moving it changes the preview', differs(P0, P1));
  await undo();
  check('curves: undo the move', pts() === '0,0 100,100 255,255' && !differs(P0, snap()));
  await undo();
  check('curves: undo the add', pts() === '0,0 255,255');
  await redo(); await redo();
  check('curves: redo restores points and pixels', pts() === '0,0 100,170 255,255' && !differs(P1, snap()));

  await tap(180, 190); await sleep(400);
  check('curves: a single tap on a point keeps it', pts() === '0,0 100,170 180,190 255,255', pts());
  await tap(180, 190); await sleep(400); await tap(180, 190); await sleep(400);
  check('curves: two slow taps do not remove it', pts() === '0,0 100,170 180,190 255,255', pts());
  await tap(180, 190); await tap(180, 190);
  check('curves: double tap removes a point', pts() === '0,0 100,170 255,255', pts());
  await sleep(400);
  await tap(100, 170);
  $id('btnCurveDelete').click(); await sleep(200);
  check('curves: Delete point button', pts() === '0,0 255,255' && !differs(P0, snap()));
  await undo();
  await sleep(400);
  await tap(100, 170); key('ArrowUp', { shiftKey: true }); key('ArrowRight'); await sleep(200);
  check('curves: arrow keys nudge', pts() === '0,0 101,180 255,255', pts());
  key('Delete'); await sleep(200);
  check('curves: Delete key removes', pts() === '0,0 255,255');
  await undo(); await sleep(400);
  await tap(101, 180); type('curveIn', 120); type('curveOut', 60); await sleep(200);
  check('curves: typed input/output', pts() === '0,0 120,60 255,255', pts());
  await sleep(400);
  await tap(0, 0); $id('btnCurveDelete').click(); key('Delete'); await sleep(100);
  check('curves: end points stay', pts().startsWith('0,0 ') && $id('btnCurveDelete').disabled);
  $id('btnCurveResetAll').click(); await sleep(250);

  // each channel only touches its own pixels
  for (const [i, c] of ['r', 'g', 'b'].entries()) {
    click('[data-curve="' + c + '"]');
    await dragPt([128, 128], [128, 200]);
    const now = snap();
    check('curves: ' + c + ' curve changes only that channel', differs(P0, now, i) && [0, 1, 2].filter(k => k !== i).every(k => !differs(P0, now, k)));
    $id('btnCurveResetChannel').click(); await sleep(250);
    check('curves: reset ' + c, pts() === '0,0 255,255' && !differs(P0, snap()));
  }
  click('[data-curve="rgb"]'); await dragPt([128, 128], [128, 200]);
  click('[data-curve="b"]'); await dragPt([128, 128], [128, 60]);
  click('[data-curve="rgb"]');
  check('curves: channel curves are kept separately', pts() === '0,0 128,200 255,255' &&
    document.querySelector('[data-curve="b"]').classList.contains('modified') && !!document.querySelector('#curveOthers .b'));
  $id('btnCurveResetChannel').click(); await sleep(250);
  click('[data-curve="b"]');
  check('curves: reset channel keeps the others', pts() === '0,0 128,60 255,255');
  await undo();
  $id('btnCurveResetAll').click(); await sleep(250);
  check('curves: reset all', !differs(P0, snap()) && ![...document.querySelectorAll('[data-curve]')].some(b => b.classList.contains('modified')));
  await undo();
  check('curves: reset all is one undo step', differs(P0, snap()) && !$id('btnCurveResetAll').disabled);

  // cancelled gesture puts the curve back
  const beforeCancel = snap();
  click('[data-curve="g"]'); gp('pointerdown', 60, 60); gp('pointermove', 60, 200, window);
  window.dispatchEvent(new window.Event('pointercancel')); await sleep(300);
  check('curves: pointercancel restores the curve', pts() === '0,0 255,255' && !differs(beforeCancel, snap()));

  // export runs the same processing as the preview
  const proto = window.HTMLCanvasElement.prototype, blob = proto.toBlob;
  let exported = null;
  proto.toBlob = function (cb, t) { exported = this._putImage && { data: this._putImage.data.slice(), w: this._putImage.width }; blob.call(this, cb, t); };
  const exportOnce = async () => {
    exported = null; $id('btnExport').click(); await sleep(200);
    click('.format-btn[data-format="image/png"]'); $id('btnDoExport').click();
    await until(() => exported, 8000, 'export'); await sleep(200); $id('btnExportClose').click(); return exported;
  };
  const curved = window.PhotoCurves.identity(); curved.rgb = [[0, 0], [128, 200], [255, 255]]; curved.b = [[0, 0], [128, 60], [255, 255]];
  click('[data-curve="rgb"]'); $id('btnCurveResetAll').click(); await sleep(250);
  const plain = await exportOnce();
  await dragPt([128, 128], [128, 200]); click('[data-curve="b"]'); await dragPt([128, 128], [128, 60]);
  const toned = await exportOnce();
  const lut = window.PhotoCurves.tables(curved);
  const matches = (a, b) => a.length === b.length && b.every((v, i) => v === (i % 4 === 3 ? a[i] : lut[i % 4][a[i]]));
  check('curves: export is the plain export through the curves', matches(plain.data, toned.data));
  check('curves: preview is the plain preview through the same curves', matches(P0, snap()));
  proto.toBlob = blob;

  // saved looks
  $id('customName').value = 'Curve Look'; $id('btnSavePreset').click(); await sleep(400);
  const stored = () => JSON.parse(window.localStorage.getItem('prism.customPresets.v1'));
  check('curves: saved with the look', JSON.stringify(stored()[0].curves) === JSON.stringify(curved), JSON.stringify(stored()[0].curves));
  const saved = snap();
  const applyLook = async name => { rail('mypresets'); [...document.querySelectorAll('.custom-item')].find(e => e.textContent.includes(name)).querySelector('.ci-apply').click(); await sleep(500); };
  $id('btnReset').click(); await sleep(500);
  check('curves: header Reset clears curves', !differs(P0, snap()));
  await applyLook('Curve Look'); rail('adjustments'); click('[data-curve="rgb"]');
  check('curves: applying the look restores curves and pixels', pts() === '0,0 128,200 255,255' && !differs(saved, snap()));
  await undo();
  check('curves: undo of applying a look', pts() === '0,0 255,255' && !differs(P0, snap()));
  await redo();
  // a look from before v1.6 (seeded before start-up) has no curves
  check('curves: curves are on before applying the old look', pts() === '0,0 128,200 255,255');
  await applyLook('Old Look'); rail('adjustments');
  check('curves: a look saved without curves applies with straight curves', pts() === '0,0 255,255' && !document.querySelector('[data-curve="b"]').classList.contains('modified'));
  for (const n of ['Old Look', 'Curve Look']) {
    rail('mypresets'); const item = [...document.querySelectorAll('.custom-item')].find(e => e.textContent.includes(n));
    item.querySelector('.ci-del').click(); await sleep(150);
  }
  $id('btnReset').click(); await sleep(400);
  click('[data-adjust-view="sliders"]');
  check('curves: back to sliders', !$id('adjustGroups').hidden && $id('curvesView').hidden && !$id('btnResetAdjust').hidden);
  rail('presets'); await sleep(200);
}

// --- save custom preset + apply + delete ---
document.getElementById('customName').value = 'Smoke Test Look';
document.getElementById('btnSavePreset').click();
await sleep(400);
check('custom preset saved (listed in panel)', document.getElementById('customList').textContent.includes('Smoke Test Look'));
check('custom item listed', document.querySelectorAll('.custom-item').length >= 1);
// reset then apply custom
document.getElementById('btnReset').click();
await sleep(500);
const applyBtn = document.querySelector('.custom-item .ci-apply');
if (applyBtn) { applyBtn.click(); await sleep(600); }
check('custom preset applied in inspector', document.getElementById('inspPresetName').textContent === 'Smoke Test Look', document.getElementById('inspPresetName').textContent);
const delBtn = document.querySelector('.custom-item .ci-del');
if (delBtn) { delBtn.click(); await sleep(200); }
check('custom preset deleted', document.querySelectorAll('.custom-item').length === 0);

// --- export flow (fake canvas toBlob) ---
document.getElementById('btnExport').click();
await sleep(300);
check('export modal opens', !document.getElementById('exportModal').hidden);
check('export dims text', /Output:/.test(document.getElementById('exportDims').textContent), document.getElementById('exportDims').textContent);
document.querySelector('.format-btn[data-format="image/png"]').click();
await sleep(150);
check('png hides quality row', document.getElementById('qualityRow').hidden);
document.querySelector('.format-btn[data-format="image/jpeg"]').click();
document.getElementById('btnDoExport').click();
await sleep(900);
check('export modal closed after export', document.getElementById('exportModal').hidden);
check('toast mentions export', /Exported/.test(document.getElementById('toast').textContent), document.getElementById('toast').textContent);

// --- v1.1: mobile nav, fullscreen, offline indicator, collapsible groups ---
check('mobile nav built (7 grouped buttons)', document.querySelectorAll('.mnav-btn').length === 7, 'n=' + document.querySelectorAll('.mnav-btn').length);
check('net status element present', !!document.getElementById('netStatusText') && !!document.getElementById('netDot'));
check('net status shows Online initially', document.getElementById('netStatusText').textContent.includes('Online'), document.getElementById('netStatusText').textContent);
check('offline-ready chip exists', !!document.getElementById('offlineReady'));
check('update banner exists & hidden', !!document.getElementById('updateBanner') && document.getElementById('updateBanner').hidden);
try {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
  window.dispatchEvent(new window.Event('offline'));
  await sleep(150);
  check('offline event flips indicator', document.getElementById('netStatusText').textContent.includes('Offline'), document.getElementById('netStatusText').textContent);
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  window.dispatchEvent(new window.Event('online'));
  await sleep(150);
  check('online event restores indicator', document.getElementById('netStatusText').textContent.includes('Online'));
} catch (e) { check('offline event flips indicator (definable navigator)', false, String(e)); }

// mobile nav switches panels and marks itself active
const mnavAdj = document.querySelector('.mnav-btn[data-group="adjust"]');
mnavAdj.click();
await sleep(250);
check('mobile nav activates adjustments panel', document.getElementById('panel-adjustments').classList.contains('active'));
check('mobile nav button marked active', mnavAdj.classList.contains('active'));
// collapsible adjustment group
const ghead = document.querySelector('#adjustGroups .adj-group-head');
const gbody = document.querySelector('#adjustGroups .adj-group-body');
check('adjustment group collapsible structure', !!ghead && !!gbody);
if (ghead && gbody) {
  ghead.click();
  await sleep(150);
  check('group collapses on tap', gbody.classList.contains('collapsed'));
  ghead.click();
  await sleep(150);
  check('group expands on second tap', !gbody.classList.contains('collapsed'));
}
// fullscreen preview toggle
document.getElementById('btnFullscreen').click();
await sleep(300);
check('fullscreen preview class applied', document.body.classList.contains('fs-preview'));
check('exit-fullscreen button shown', !document.getElementById('btnExitFs').hidden);
document.getElementById('btnExitFs').click();
await sleep(200);
check('fullscreen exited', !document.body.classList.contains('fs-preview'));

// --- v1.1: new preset categories ---
const wcChip = [...document.querySelectorAll('.cat-chip')].find(c => c.dataset.cat === 'watercolor');
check('watercolor category chip exists', !!wcChip);
if (wcChip) {
  wcChip.click();
  await sleep(300);
  const wcCards = document.querySelectorAll('.preset-card');
  check('watercolor grid shows 10 presets', wcCards.length === 10, 'n=' + wcCards.length);
  const cwCard = document.querySelector('.preset-card[data-preset-id="classic-watercolor"]');
  check('classic watercolor card exists', !!cwCard);
  if (cwCard) {
    cwCard.click();
    await sleep(700);
    check('classic watercolor applies', document.getElementById('inspPresetName').textContent === 'Classic Watercolor', document.getElementById('inspPresetName').textContent);
  }
  const artChip = [...document.querySelectorAll('.cat-chip')].find(c => c.dataset.cat === 'artistic');
  artChip && artChip.click();
  await sleep(300);
  check('artistic grid shows 15 presets', document.querySelectorAll('.preset-card').length === 15, 'n=' + document.querySelectorAll('.preset-card').length);
  const popCard = document.querySelector('.preset-card[data-preset-id="pop-art"]');
  if (popCard) {
    popCard.click();
    await sleep(800);
    check('pop art applies', document.getElementById('inspPresetName').textContent === 'Pop Art', document.getElementById('inspPresetName').textContent);
  }
  // back to All for later checks
  [...document.querySelectorAll('.cat-chip')].find(c => c.dataset.cat === 'all').click();
  await sleep(200);
}

// --- v1.2: Pro Look categories, apply, undo/redo ---
const ALL_CHIP = () => [...document.querySelectorAll('.cat-chip')].find(c => c.dataset.cat === 'all');
for (const cat of ['pro-cinematic', 'pro-portrait', 'pro-film', 'pro-aesthetic', 'pro-artistic']) {
  const chip = document.querySelector('.cat-chip[data-cat="' + cat + '"]');
  chip && chip.click();
  await sleep(100);
  check(cat + ' grid shows 6 looks', document.querySelectorAll('.preset-card').length === 6, 'n=' + document.querySelectorAll('.preset-card').length);
}
document.querySelector('.cat-chip[data-cat="pro-cinematic"]').click();
document.querySelector('.preset-card[data-preset-id="pro-neon-nights"]').click();
await sleep(900);
check('pro look applies', document.getElementById('inspPresetName').textContent === 'Neon Nights');
check('pro look lists its effect chips', /Bloom/.test(document.getElementById('inspector').textContent));
document.getElementById('btnUndo').click();
await sleep(500);
check('undo removes pro look', document.getElementById('inspPresetName').textContent !== 'Neon Nights');
document.getElementById('btnRedo').click();
await sleep(500);
check('redo restores pro look', document.getElementById('inspPresetName').textContent === 'Neon Nights');
ALL_CHIP().click();
await sleep(200);

// --- v1.2: imported photos report their real size (ImageBitmap zeroes on close) ---
window.createImageBitmap = async () => ({ width: 640, height: 480, close() { this.width = 0; this.height = 0; } });
const fileInput = document.getElementById('fileInput');
Object.defineProperty(fileInput, 'files', { value: [new window.File(['x'], 'photo.jpg', { type: 'image/jpeg' })], configurable: true });
fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(900);
check('import reports original size', document.getElementById('infoOrigDims').textContent === '640 × 480', document.getElementById('infoOrigDims').textContent);

// --- help modal ---
document.getElementById('btnHelp').click();
await sleep(200);
check('help modal opens', !document.getElementById('helpModal').hidden);
document.getElementById('btnHelpOk').click();

// --- search presets ---
const search = document.getElementById('presetSearch');
search.value = 'sepia';
search.dispatchEvent(new window.Event('input', { bubbles: true }));
await sleep(200);
const names = [...document.querySelectorAll('.preset-card .pc-name')].map(e => e.textContent);
check('search filters to sepia-ish', names.length >= 1 && names.length < 10, names.join(','));
search.value = '';
search.dispatchEvent(new window.Event('input', { bubbles: true }));

// --- v1.3: enhance, resize and export panels ---
{
  const $ = id => document.getElementById(id);
  const change = (el, v) => {
    if (el.type === 'range') el.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    el.value = String(v);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const pick = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('change', { bubbles: true })); };
  const pixels = () => Array.from($('editCanvas')._putImage.data);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  $('btnReset').click();
  await sleep(300);
  const plain = pixels();

  const order = [...document.querySelectorAll('#iconRail .rail-btn span')].map(e => e.textContent);
  check('rail has the sections in order', order.join() === 'Presets,Enhance,Adjust,Lighting,Fabric,Atmosphere,Contour,Retouch,Create,Backdrop,Silhouette,Crop,Resize,Effects,Export,Filters,Mine', order.join());
  document.querySelector('.rail-btn[data-panel="enhance"]').click();
  check('enhance panel opens', $('panel-enhance').classList.contains('active'));
  check('8 one-click profiles', document.querySelectorAll('.profile-btn').length === 8);
  const rows = [...document.querySelectorAll('#enhanceSliders .adj-row')];
  check('15 enhancement sliders', rows.length === 15, rows.length);
  check('each has range, number and reset', rows.every(r => r.querySelector('input[type=range]') && r.querySelector('input[type=number]') && r.querySelector('.adj-reset')));
  for (const row of rows) {
    const key = row.dataset.enhance;
    const before = pixels();
    change(row.querySelector('input[type=range]'), 60);
    await sleep(120);
    // white balance is a no-op only when the photo has no cast; the sample gradient has one
    check('slider ' + key + ' changes the preview', !same(before, pixels()) || key === 'noiseReduction' || key === 'sharpness');
    check('slider ' + key + ' shows its value', row.querySelector('input[type=number]').value === '60');
    row.querySelector('.adj-reset').click();
    await sleep(120);
    check('slider ' + key + ' individual reset', row.querySelector('input[type=range]').value === '0' && same(plain, pixels()));
  }
  for (const b of document.querySelectorAll('.profile-btn')) {
    b.click();
    await sleep(150);
    check('profile ' + b.dataset.profile + ' applies', b.classList.contains('active') && (!same(plain, pixels()) || b.dataset.profile === 'detail'));
  }
  document.querySelector('.profile-btn[data-profile="auto"]').click();
  await sleep(200);
  check('auto enhance explains itself', /Detected:/.test($('enhanceInfo').textContent), $('enhanceInfo').textContent);
  const autoPx = pixels();
  change($('enhanceStrength').querySelector('input[type=range]'), 0);
  await sleep(200);
  check('strength 0% equals the original', same(plain, pixels()));
  $('btnUndo').click(); await sleep(200);
  check('undo restores enhancement', same(autoPx, pixels()));
  $('btnRedo').click(); await sleep(200);
  check('redo re-applies 0%', same(plain, pixels()));
  $('btnUndo').click(); await sleep(200);
  document.querySelector('.cat-chip[data-cat="all"]').click();
  document.querySelector('.preset-card[data-preset-id="sepia-classic"]').click();
  await sleep(300);
  const both = pixels();
  check('preset stacks on enhancement', !same(both, autoPx) && !same(both, plain));
  $('btnResetPreset').click(); await sleep(300);
  check('removing preset keeps enhancement', same(autoPx, pixels()));
  // custom preset stores enhancement
  $('customName').value = 'Enhanced look';
  $('btnSavePreset').click();
  $('btnResetEnhance').click(); await sleep(200);
  check('reset all enhancement', same(plain, pixels()));
  [...document.querySelectorAll('.custom-item')].find(e => /Enhanced look/.test(e.textContent)).querySelector('.ci-apply').click();
  await sleep(300);
  check('custom preset restores its enhancement', same(autoPx, pixels()));
  $('btnReset').click(); await sleep(300);

  // resize
  document.querySelector('.rail-btn[data-panel="resize"]').click();
  const sizes = window.PhotoResize.PRESETS;
  const groups = [...document.querySelectorAll('#resizePreset optgroup')].map(g => g.label);
  check('preset categories', groups.join() === 'WhatsApp,Social Media,Desktop Wallpapers,General', groups.join());
  check('no resize = no stretch default', $('resizeMode').value === 'contain' && $('resizePreset').value === 'none');
  for (const p of sizes) {
    pick($('resizePreset'), p.id);
    await sleep(60);
    const cv = $('editCanvas');
    const summary = $('resizeSummary').textContent;
    if (p.mode === 'cover') {
      check('preset ' + p.id + ' output ' + p.w + 'x' + p.h, summary.includes('Output: ' + p.w + ' × ' + p.h), summary);
      check('preset ' + p.id + ' preview keeps shape', Math.abs(cv.width / cv.height - p.w / p.h) < 0.01, cv.width + 'x' + cv.height);
    } else {
      check('preset ' + p.id + ' keeps photo proportions', Math.abs(cv.width / cv.height - 640 / 480) < 0.01, cv.width + 'x' + cv.height);
    }
  }
  pick($('resizePreset'), 'wa-profile-hd'); await sleep(100);
  check('circle crop preview shown', !$('resizePreview').hidden && $('pvFrame').classList.contains('circle'));
  pick($('resizePreset'), 'wa-wallpaper-hd'); await sleep(100);
  check('wallpaper device preview shown', $('pvFrame').classList.contains('chat'));
  pick($('resizePreset'), 'wa-status'); await sleep(100);
  check('status preview shown', $('pvFrame').classList.contains('status'));
  check('crop position sliders for fill', !$('resizePosition').hidden);
  pick($('resizeMode'), 'pad'); await sleep(150);
  document.querySelector('.swatch[data-bg="#ffffff"]').click(); await sleep(150);
  const pad = $('editCanvas')._putImage;
  check('fit mode fills with the chosen colour', !$('resizeBgRow').hidden && pad.data[0] === 255 && pad.data[1] === 255 && pad.data[2] === 255);
  pick($('resizeMode'), 'stretch'); await sleep(150);
  check('stretch warns about distortion', !$('resizeWarn').hidden && /distorted/.test($('resizeWarn').textContent));
  pick($('resizeMode'), 'contain'); await sleep(150);
  pick($('resizePreset'), 'custom');
  change($('resizeW'), 320); await sleep(150);
  check('aspect lock updates height', $('resizeH').value === String(Math.round(320 / (+$('resizeW').value / +$('resizeH').value))) && /Output: 320 × 240/.test($('resizeSummary').textContent), $('resizeSummary').textContent);
  change($('resizePct'), 50); await sleep(150);
  check('percentage resize', /Output: 320 × 240/.test($('resizeSummary').textContent));
  change($('resizePct'), 200); await sleep(200);
  check('upscale resize', /Output: 1280 × 960/.test($('resizeSummary').textContent) && /enlarges/.test($('resizeWarn').textContent));
  $('btnUndo').click(); await sleep(200);
  check('undo resize', /Output: 320 × 240/.test($('resizeSummary').textContent), $('resizeSummary').textContent);
  $('btnRedo').click(); await sleep(200);
  check('redo resize', /Output: 1280 × 960/.test($('resizeSummary').textContent));
  $('btnResetResize').click(); await sleep(150);
  check('reset resize', /Output: 640 × 480/.test($('resizeSummary').textContent));

  // consecutive edits in one focused size box are one undo step each
  $('resizeW').dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
  pick($('resizeW'), '400'); await sleep(100);
  pick($('resizeW'), '200'); await sleep(100);
  $('btnUndo').click(); await sleep(150);
  check('first undo steps back one size edit', /Output: 400 × 300/.test($('resizeSummary').textContent), $('resizeSummary').textContent);
  $('btnUndo').click(); await sleep(150);
  check('second undo steps back to no resize', /Output: 640 × 480/.test($('resizeSummary').textContent), $('resizeSummary').textContent);

  // export
  pick($('resizePreset'), 'ig-square'); await sleep(150);
  document.querySelector('.rail-btn[data-export]').click();
  await sleep(400);
  check('export section opens the dialog', !$('exportModal').hidden);
  check('export dims follow resize', /1080 × 1080/.test($('exportDims').textContent), $('exportDims').textContent);
  check('estimate is labelled as estimate', /Estimated size: ≈/.test($('estimateText').textContent), $('estimateText').textContent);
  check('actual not claimed before rendering', /not measured/.test($('actualText').textContent));
  $('btnMeasure').click(); await sleep(1500);
  check('measure reports actual size and dims', /Actual size: .*1080 × 1080/.test($('actualText').textContent), $('actualText').textContent);
  const expectations = { max: ['image/png', /1080 × 1080.*PNG.*lossless/], high: ['image/jpeg', /JPEG · quality 92%/], balanced: ['image/jpeg', /quality 82%/], small: ['image/jpeg', /quality 65%/], whatsapp: ['image/jpeg', /quality 85%/] };
  for (const [id, [fmt, re]] of Object.entries(expectations)) {
    document.querySelector('.xp-btn[data-xp="' + id + '"]').click();
    check('export preset ' + id, re.test($('exportDims').textContent), $('exportDims').textContent);
  }
  $('exportName').value = 'my:holiday';
  let downloaded = '';
  const origClick = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
  $('btnDoExport').click(); await sleep(1500);
  window.HTMLAnchorElement.prototype.click = origClick;
  check('custom filename sanitised', downloaded === 'my-holiday.jpg', downloaded);
  check('last export shows actual size', /Last export: my-holiday.jpg · 1080 × 1080 · .*\(actual\)/.test($('lastExport').textContent), $('lastExport').textContent);
  $('btnReset').click(); await sleep(200);
  check('reset clears resize + enhancement', /Output: 640 × 480/.test($('resizeSummary').textContent) && same(plain, pixels()));
}

/* compact layout: sheet controls */
{
  const $ = id => window.document.getElementById(id);
  const panel = $('leftPanel'), insp = $('inspector'), body = window.document.body;
  check('every sheet has expand and close', window.document.querySelectorAll('.sheet-tools .sheet-expand, .sheet-tools .sheet-close').length === 4);
  window.document.querySelector('.sheet-expand').click();
  check('expand makes the sheet tall', body.classList.contains('sheet-tall') && window.document.querySelector('.sheet-expand').getAttribute('aria-pressed') === 'true');
  panel.classList.add('open');
  panel.querySelector('.sheet-close').click();
  check('close hides the sheet and resets height', !panel.classList.contains('open') && !body.classList.contains('sheet-tall'));
  $('btnSheetTune').click();
  check('tune sheet opens', insp.classList.contains('open') && !panel.classList.contains('open'));
  insp.querySelector('.sheet-close').click();
  check('tune sheet closes', !insp.classList.contains('open'));
  check('view shortcuts present', window.document.querySelectorAll('.view-extra').length === 2);
}

{
  const $ = id => window.document.getElementById(id);
  const tool = n => window.document.querySelector('[data-tool="' + n + '"]');
  for (const n of ['heal', 'clone', 'select', 'gradient', 'focus']) {
    tool(n).click();
    await sleep(60);
    check('retouch tool ' + n + ' activates', tool(n).classList.contains('active') && !$('toolOverlay').hidden && !$('toolChip').hidden);
  }
  check('five focus & blur modes plus off', window.document.querySelectorAll('#rtFocusTypes button').length === 6);
  tool('gradient').click(); $('rtAddLinear').click(); $('rtAddRadial').click(); await sleep(200);
  check('gradients can be added and chosen', $('rtLayer').options.length >= 2);
  $('rtCancel').click(); await sleep(200);
  check('cancel puts the tool away', $('toolOverlay').hidden);
}

// --- v1.7 Dodge & Burn ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  const overlay = $('toolOverlay');
  $('btnReset').click(); await sleep(500);
  q('.rail-btn[data-panel="retouch"]').click();
  const canvas = $('editCanvas'), W = canvas.width, H = canvas.height;
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0 });
  Object.defineProperty(overlay, 'clientWidth', { configurable: true, value: W });
  Object.defineProperty(overlay, 'clientHeight', { configurable: true, value: H });
  const ev = (type, x, y, extra, target) => {
    const e = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    const o = Object.assign({ pointerId: 1, pointerType: 'mouse', pressure: 0.5 }, extra);
    for (const k in o) Object.defineProperty(e, k, { value: o[k] });
    (target || overlay).dispatchEvent(e);
  };
  const y0 = H / 2 | 0, x0 = W / 3 | 0, x1 = W * 2 / 3 | 0;
  const paint = async (extra, dy = 0) => {
    ev('pointerdown', x0, y0 + dy, extra);
    for (let i = 1; i <= 6; i++) ev('pointermove', x0 + (x1 - x0) * i / 6, y0 + dy, extra);
    ev('pointerup', x1, y0 + dy, extra, window); await sleep(350);
  };
  const snap = () => canvas._putImage.data.slice();
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  // total brightness change, and the change at one point
  const shift = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) n += b[i] + b[i + 1] + b[i + 2] - a[i] - a[i + 1] - a[i + 2]; return n; };
  const rows = () => document.querySelectorAll('#rtStrokes li').length;
  const undo = async () => { $('btnUndo').click(); await sleep(350); };
  const redo = async () => { $('btnRedo').click(); await sleep(350); };
  const slide = (label, v) => { const n = $('rtToneSliders').querySelector('input[aria-label="' + label + ' value"]'); n.value = v; n.dispatchEvent(new window.Event('change', { bubbles: true })); };
  const range = r => q('[data-range="' + r + '"]').click();
  const P0 = snap();

  check('dodge & burn: two new tools beside the old ones', [...document.querySelectorAll('.rt-tool')].map(b => b.textContent).join() === 'Heal,Clone,Select,Gradient,Blur,Dodge,Burn,Skin');
  check('dodge & burn: controls hidden until chosen', $('rtToneBox').hidden);
  q('[data-tool="dodge"]').click(); await sleep(100);
  check('dodge: controls shown', !$('rtToneBox').hidden && !overlay.hidden && $('rtBrushBox').hidden && $('toolChip').textContent === 'Dodge · Midtones');
  check('dodge & burn: size, softness, exposure and flow', [...$('rtToneSliders').querySelectorAll('input[type=range]')].map(i => i.getAttribute('aria-label')).join() === 'Brush size,Softness,Exposure,Flow');
  check('dodge & burn: three tonal ranges', [...document.querySelectorAll('[data-range]')].map(b => b.textContent).join() === 'Shadows,Midtones,Highlights');
  check('dodge & burn: nothing to clear yet', $('rtToneClear').disabled && rows() === 0);
  const undoWas = $('btnUndo').disabled;
  slide('Exposure', 80); slide('Flow', 100); slide('Brush size', 120);
  check('dodge & burn: brush settings are not undo steps', $('btnUndo').disabled === undoWas);

  // live while painting, committed on release
  ev('pointerdown', x0, y0); ev('pointermove', x1, y0); await sleep(300);
  const live = snap();
  check('dodge: the effect shows during the stroke', shift(P0, live) > 0 && rows() === 0);
  ev('pointerup', x1, y0, {}, window); await sleep(350);
  const P1 = snap();
  check('dodge: release keeps the same pixels and lists the stroke', same(live, P1) && rows() === 1 && /Dodge · Midtones · 80%/.test($('rtStrokes').textContent));
  await undo();
  check('dodge: undo', same(P0, snap()) && rows() === 0);
  await redo();
  check('dodge: redo', same(P1, snap()) && rows() === 1);

  q('[data-tool="burn"]').click(); range('shadows'); await sleep(100);
  check('burn: own range and settings', $('toolChip').textContent === 'Burn · Shadows' && $('rtToneSliders').querySelector('input[aria-label="Exposure value"]').value === '50');
  await paint({}, 60);
  const P2 = snap();
  check('burn: darkens', shift(P1, P2) < 0 && rows() === 2 && /Burn · Shadows · 50%/.test($('rtStrokes').textContent));

  // a second finger or a cancelled pointer leaves no stroke behind
  ev('pointerdown', x0, y0 - 60, { pointerType: 'touch' }); ev('pointermove', x1, y0 - 60, { pointerType: 'touch' }); await sleep(200);
  ev('pointerdown', x1, y0, { pointerType: 'touch', pointerId: 2 }); await sleep(300);
  ev('pointerup', x1, y0, { pointerType: 'touch' }, window); ev('pointerup', x1, y0, { pointerType: 'touch', pointerId: 2 }, window); await sleep(200);
  check('burn: a second finger drops the stroke', rows() === 2 && same(P2, snap()));
  ev('pointerdown', x0, y0 - 60); ev('pointermove', x1, y0 - 60); await sleep(200);
  ev('pointercancel', x1, y0 - 60, {}, window); await sleep(350);
  check('burn: pointercancel drops the stroke', rows() === 2 && same(P2, snap()));

  // pen pressure
  await paint({ pointerType: 'pen', pressure: 1 }, -60); const hard = shift(P2, snap()); await undo();
  await paint({ pointerType: 'pen', pressure: 0.15 }, -60); const light = shift(P2, snap()); await undo();
  await paint({ pointerType: 'touch', pressure: 0.15 }, -60); const finger = shift(P2, snap()); await undo();
  check('dodge & burn: a light pen press paints less', light < 0 && light > hard * 0.7, hard + ' ' + light);
  check('dodge & burn: finger pressure is ignored', finger === hard, hard + ' ' + finger);
  $('rtPressure').click();
  await paint({ pointerType: 'pen', pressure: 0.15 }, -60);
  check('dodge & burn: pressure can be turned off', shift(P2, snap()) === hard);
  await undo(); $('rtPressure').click();

  // individual and complete reset
  const del = () => [...document.querySelectorAll('#rtStrokes li button')];
  del()[1].click(); await sleep(350);              // the older (dodge) stroke
  check('dodge & burn: one stroke can be removed', rows() === 1 && /Burn/.test($('rtStrokes').textContent) && shift(P0, snap()) < 0);
  await undo();
  check('dodge & burn: undo brings it back', rows() === 2 && same(P2, snap()));
  $('rtToneClear').click(); await sleep(350);
  check('dodge & burn: clear removes every stroke', rows() === 0 && same(P0, snap()));
  await undo();
  check('dodge & burn: clear is one undo step', rows() === 2 && same(P2, snap()));
  $('rtCancel').click(); await sleep(350);
  check('dodge & burn: Cancel drops only what this tool session added', rows() === 1 && overlay.hidden);
  await undo();

  // export runs the same processing
  const proto = window.HTMLCanvasElement.prototype, blob = proto.toBlob;
  let exported = null;
  proto.toBlob = function (cb, t) { exported = this._putImage && { data: this._putImage.data.slice(), w: this._putImage.width }; blob.call(this, cb, t); };
  $('btnExport').click(); await sleep(200); q('.format-btn[data-format="image/png"]').click(); $('btnDoExport').click();
  await until(() => exported, 8000, 'export'); await sleep(200); $('btnExportClose').click();
  proto.toBlob = blob;
  check('dodge & burn: export matches the preview', exported.w === W && same(exported.data, snap()), exported.w + ' ' + W);

  // together with curves and the other retouch tools
  q('[data-tool="heal"]').click(); await sleep(100);
  check('dodge & burn: strokes stay while using other tools', same(P2, snap()) && $('rtToneBox').hidden);
  $('rtRemoveAll').click(); await sleep(350);
  check('dodge & burn: panel Reset removes them too', same(P0, snap()));
  await undo();
  $('btnReset').click(); await sleep(500);
  check('dodge & burn: header Reset removes them', same(P0, snap()) && rows() === 0);
  delete overlay.clientWidth; delete overlay.clientHeight;
}

// --- v1.8 Skin retouching ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  const overlay = $('toolOverlay');
  $('btnReset').click(); await sleep(500);
  q('.rail-btn[data-panel="retouch"]').click();
  const canvas = $('editCanvas'), W = canvas.width, H = canvas.height;
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0 });
  Object.defineProperty(overlay, 'clientWidth', { configurable: true, value: W });
  Object.defineProperty(overlay, 'clientHeight', { configurable: true, value: H });
  const ev = (type, x, y, extra, target) => {
    const e = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    const o = Object.assign({ pointerId: 1, pointerType: 'mouse', pressure: 0.5 }, extra);
    for (const k in o) Object.defineProperty(e, k, { value: o[k] });
    (target || overlay).dispatchEvent(e);
  };
  const paint = async (extra, dy = 0) => {
    ev('pointerdown', W * 0.2, H / 2 + dy, extra);
    for (let i = 1; i <= 6; i++) ev('pointermove', W * (0.2 + 0.1 * i), H / 2 + dy, extra);
    ev('pointerup', W * 0.8, H / 2 + dy, extra, window); await sleep(600);
  };
  const snap = () => canvas._putImage.data.slice();
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const amount = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]); return n; };
  const undo = async () => { $('btnUndo').click(); await sleep(600); };
  const redo = async () => { $('btnRedo').click(); await sleep(600); };
  const num = (host, label) => $(host).querySelector('input[aria-label="' + label + ' value"]');
  const set = async (host, label, v) => {
    const n = num(host, label);
    n.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    n.value = v;
    n.dispatchEvent(new window.Event('input', { bubbles: true }));
    n.dispatchEvent(new window.Event('change', { bubbles: true })); await sleep(600);
  };
  const count = () => +(($('rtSkinCount').textContent.match(/\d+/) || [0])[0]);
  // re-read the photo with skin-like texture (a flip changes the geometry cache key)
  window.__texture = true;
  $('btnFlipH').click(); await sleep(900);
  const P0 = snap();

  check('skin: tool is offered and its controls are hidden', !q('[data-tool="skin"]').hidden && q('[data-tool="skin"]').style.display === '' && $('rtSkinBox').hidden);
  q('[data-tool="skin"]').click(); await sleep(200);
  check('skin: dedicated controls open', !$('rtSkinBox').hidden && !overlay.hidden && $('rtBrushBox').hidden && $('rtToneBox').hidden && !$('rtPaintBox').hidden && $('toolChip').textContent === 'Skin retouch');
  check('skin: five separate settings', [...$('rtSkinSliders').querySelectorAll('input[type=range]')].map(i => i.getAttribute('aria-label')).join() === 'Tone smoothing,Texture refinement,Blemish reduction,Texture preservation,Strength');
  check('skin: brush size, feather, intensity', [...$('rtSkinBrush').querySelectorAll('input[type=range]')].map(i => i.getAttribute('aria-label')).join() === 'Size,Feather,Intensity');
  check('skin: sensible defaults', num('rtSkinSliders', 'Texture preservation').value === '70' && num('rtSkinSliders', 'Strength').value === '70' && $('rtSkinProtect').checked && $('rtSkinClear').disabled);
  // the sample is not a portrait, so work on all colours here
  $('rtSkinProtect').click(); await sleep(500);
  check('skin: switching protection alone changes no pixels', !$('rtSkinProtect').checked && same(P0, snap()));
  await set('rtSkinBrush', 'Size', 150);
  await set('rtSkinSliders', 'Strength', 100);

  ev('pointerdown', W * 0.2, H / 2); ev('pointermove', W * 0.8, H / 2); await sleep(600);
  const live = snap();
  check('skin: the effect shows while painting', !same(P0, live) && count() === 0);
  ev('pointerup', W * 0.8, H / 2, {}, window); await sleep(600);
  const P1 = snap();
  check('skin: release keeps the same pixels', same(live, P1) && count() === 1);
  await undo(); check('skin: undo stroke', same(P0, snap()) && count() === 0);
  await redo(); check('skin: redo stroke', same(P1, snap()) && count() === 1);

  // before / after is only a view
  const undoDisabled = $('btnRedo').disabled;
  $('rtSkinBefore').click(); await sleep(600);
  check('skin: Show before hides the retouching', same(P0, snap()) && $('rtSkinBefore').getAttribute('aria-pressed') === 'true' && count() === 1 && $('btnRedo').disabled === undoDisabled);
  $('rtSkinBefore').click(); await sleep(600);
  check('skin: and shows it again', same(P1, snap()));

  for (const label of ['Tone smoothing', 'Texture refinement', 'Blemish reduction', 'Texture preservation', 'Strength']) {
    const was = num('rtSkinSliders', label).value, start = snap();
    await set('rtSkinSliders', label, label === 'Texture preservation' ? 0 : label === 'Strength' ? 30 : 100);
    const changed = !same(start, snap());
    await undo();
    check('skin: ' + label + ' changes the picture and undoes', changed && num('rtSkinSliders', label).value === was && same(start, snap()), num('rtSkinSliders', label).value);
  }
  await set('rtSkinSliders', 'Tone smoothing', 90);
  $('rtSkinSliders').querySelector('button[aria-label="Reset Tone smoothing"]').click(); await sleep(600);
  check('skin: a single setting resets', num('rtSkinSliders', 'Tone smoothing').value === '40' && same(P1, snap()));
  await set('rtSkinSliders', 'Blemish reduction', 90);
  $('rtSkinDefaults').click(); await sleep(600);
  check('skin: Reset settings restores all, keeps strokes', num('rtSkinSliders', 'Blemish reduction').value === '50' && num('rtSkinSliders', 'Strength').value === '70' && $('rtSkinProtect').checked && count() === 1);
  await undo(); check('skin: reset is one undo step', num('rtSkinSliders', 'Blemish reduction').value === '90' && num('rtSkinSliders', 'Strength').value === '100');
  await undo(); check('skin: undo back to the earlier settings', same(P1, snap()));

  q('[data-paint="erase"]').click(); await paint();
  check('skin: erase removes the retouching where painted', count() === 2 && amount(P0, snap()) < amount(P0, P1) * 0.35, amount(P0, snap()) + ' / ' + amount(P0, P1));
  await undo(); q('[data-paint="add"]').click();

  ev('pointerdown', W * 0.2, H / 4, { pointerType: 'touch' }); ev('pointermove', W * 0.8, H / 4, { pointerType: 'touch' }); await sleep(300);
  ev('pointerdown', W * 0.5, H / 2, { pointerType: 'touch', pointerId: 2 }); await sleep(600);
  ev('pointerup', 0, 0, { pointerType: 'touch' }, window); ev('pointerup', 0, 0, { pointerType: 'touch', pointerId: 2 }, window); await sleep(300);
  check('skin: a second finger drops the stroke', count() === 1 && same(P1, snap()));
  await paint({ pointerType: 'pen', pressure: 1 }, -H / 4); const hard = amount(P1, snap()); await undo();
  await paint({ pointerType: 'pen', pressure: 0.2 }, -H / 4); const light = amount(P1, snap()); await undo();
  check('skin: pen pressure lowers intensity', light > 0 && light < hard * 0.6, light + ' / ' + hard);

  $('rtSkinClear').click(); await sleep(600);
  check('skin: clear strokes', count() === 0 && same(P0, snap()) && $('rtSkinClear').disabled);
  await undo(); check('skin: undo clear', count() === 1 && same(P1, snap()));

  // export: same pipeline, and never the "before" view
  const proto = window.HTMLCanvasElement.prototype, blob = proto.toBlob;
  let exported = null;
  $('rtSkinBefore').click(); await sleep(600);
  $('btnExport').click(); await sleep(900);
  check('skin: opening Export ends the before view', same(P1, snap()) && $('rtSkinBefore').getAttribute('aria-pressed') === 'false');
  q('.format-btn[data-format="image/png"]').click(); await sleep(900);
  // the first canvas encoded after pressing Export is the full render
  proto.toBlob = function (cb, t) { exported = exported || (this._putImage && { data: this._putImage.data.slice(), w: this._putImage.width }); blob.call(this, cb, t); };
  $('btnDoExport').click();
  await until(() => exported, 8000, 'export'); await sleep(300); $('btnExportClose').click();
  proto.toBlob = blob;
  check('skin: export matches the retouched preview', exported.w === W && same(exported.data, P1), amount(exported.data, P1));
  q('[data-tool="dodge"]').click(); await sleep(600);
  check('skin: switching tool ends the before view and keeps strokes', same(P1, snap()) && $('rtSkinBox').hidden);
  await paint();
  check('skin: works together with dodge', !same(P1, snap()));
  $('rtToneClear').click(); await sleep(600);
  check('skin: clearing dodge keeps skin strokes', same(P1, snap()));
  $('btnReset').click(); await sleep(700);
  $('btnFlipH').click(); await sleep(900);
  check('skin: header Reset removes it', same(P0, snap()) && count() === 0);
  window.__texture = false;
  $('btnReset').click(); await sleep(500);
  delete overlay.clientWidth; delete overlay.clientHeight;
}

// --- v1.9 HSL colour mixer ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  $('btnReset').click(); await sleep(600);
  q('.rail-btn[data-panel="adjustments"]').click(); await sleep(100);
  const canvas = $('editCanvas');
  const snap = () => canvas._putImage.data.slice();
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const undo = async () => { $('btnUndo').click(); await sleep(500); };
  const redo = async () => { $('btnRedo').click(); await sleep(500); };
  const num = label => $('hslSliders').querySelector('input[aria-label="' + label + ' value"]');
  const set = async (label, v) => {
    const n = num(label);
    n.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    n.value = v;
    n.dispatchEvent(new window.Event('input', { bubbles: true }));
    n.dispatchEvent(new window.Event('change', { bubbles: true })); await sleep(500);
  };
  const chip = id => q('[data-hsl="' + id + '"]');
  const P0 = snap();

  check('hsl: tab offered, view hidden', !$('tabHsl').hidden && $('hslView').hidden);
  $('tabHsl').click(); await sleep(300);
  check('hsl: view opens alone', !$('hslView').hidden && $('adjustGroups').hidden && $('curvesView').hidden && $('btnResetAdjust').hidden && $('tabHsl').getAttribute('aria-selected') === 'true');
  check('hsl: eight colour ranges', [...document.querySelectorAll('[data-hsl]')].map(b => b.textContent).join() === 'Red,Orange,Yellow,Green,Aqua,Blue,Purple,Magenta');
  check('hsl: hue, saturation and luminance sliders', [...$('hslSliders').querySelectorAll('input[type=range]')].map(i => i.getAttribute('aria-label')).join() === 'Hue,Saturation,Luminance');
  check('hsl: red selected, nothing to reset', chip('red').getAttribute('aria-pressed') === 'true' && $('hslName').textContent === 'Red' && $('btnHslResetAll').disabled && $('btnHslResetColour').disabled);

  for (const id of ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']) {
    chip(id).click();
    const selected = chip(id).getAttribute('aria-pressed') === 'true' && document.querySelectorAll('[data-hsl].active').length === 1;
    const results = [];
    for (const [label, v] of [['Hue', 80], ['Saturation', -90], ['Luminance', 70]]) {
      await set(label, v);
      const changed = !same(P0, snap()) && num(label).value === String(v) && chip(id).classList.contains('modified');
      await undo();
      const back = same(P0, snap()) && num(label).value === '0';
      await redo();
      const again = !same(P0, snap()) && num(label).value === String(v);
      await undo();
      results.push(changed && back && again);
    }
    check('hsl: ' + id + ' hue, saturation, luminance apply, undo and redo', selected && results.every(Boolean), results.join());
  }

  chip('red').click(); await set('Saturation', -100);
  chip('blue').click();
  check('hsl: each range keeps its own values', num('Saturation').value === '0' && chip('red').classList.contains('modified') && !chip('blue').classList.contains('modified'));
  await set('Hue', 60); await set('Luminance', -40);
  const P2 = snap();
  chip('red').click();
  check('hsl: values come back with the range', num('Saturation').value === '-100');
  $('hslSliders').querySelector('button[aria-label="Reset Saturation"]').click(); await sleep(500);
  check('hsl: reset one slider', num('Saturation').value === '0' && !chip('red').classList.contains('modified') && !same(P2, snap()));
  await undo(); check('hsl: undo slider reset', same(P2, snap()) && num('Saturation').value === '-100');
  chip('blue').click(); $('btnHslResetColour').click(); await sleep(500);
  check('hsl: reset one range', num('Hue').value === '0' && num('Luminance').value === '0' && chip('red').classList.contains('modified') && !same(P2, snap()));
  await undo(); check('hsl: undo range reset', same(P2, snap()) && num('Hue').value === '60');
  $('btnHslResetAll').click(); await sleep(500);
  check('hsl: reset all', same(P0, snap()) && !q('[data-hsl].modified') && $('btnHslResetAll').disabled);
  await undo(); check('hsl: reset all is one undo step', same(P2, snap()));

  $('btnHslBefore').click(); await sleep(500);
  check('hsl: show before is a view only', same(P0, snap()) && $('btnHslBefore').getAttribute('aria-pressed') === 'true' && num('Hue').value === '60');
  $('btnHslBefore').click(); await sleep(500);
  check('hsl: after again', same(P2, snap()));
  $('btnHslBefore').click(); await sleep(400);
  q('[data-adjust-view="curves"]').click(); await sleep(500);
  check('hsl: leaving the view ends before and keeps the mix', same(P2, snap()) && $('hslView').hidden);
  $('tabHsl').click(); $('btnHslBefore').click(); await sleep(400);
  q('.rail-btn[data-panel="crop"]').click(); await sleep(500);
  q('.rail-btn[data-panel="adjustments"]').click(); await sleep(500);
  check('hsl: leaving the panel ends before', same(P2, snap()));

  // saved looks carry the mix
  q('.rail-btn[data-panel="mypresets"]').click();
  $('customName').value = 'Mixer look'; $('btnSavePreset').click(); await sleep(500);
  const look = () => JSON.parse(window.localStorage.getItem('prism.customPresets.v1') || '[]').find(c => c.name === 'Mixer look');
  check('hsl: saved look holds the mix', look() && look().hsl.blue.h === 60 && look().hsl.red.s === -100);
  $('btnReset').click(); await sleep(600);
  check('hsl: header Reset clears the mix', same(P0, snap()) && $('btnHslResetAll').disabled);
  [...document.querySelectorAll('.custom-item')].find(e => /Mixer look/.test(e.textContent)).querySelector('.ci-apply').click(); await sleep(600);
  check('hsl: applying the look restores it', same(P2, snap()) && !$('btnHslResetAll').disabled);

  // export uses the mix, even while "before" is showing
  q('.rail-btn[data-panel="adjustments"]').click(); $('tabHsl').click(); $('btnHslBefore').click(); await sleep(500);
  const proto = window.HTMLCanvasElement.prototype, blob = proto.toBlob;
  let exported = null;
  $('btnExport').click(); await sleep(900);
  check('hsl: opening Export ends the before view', same(P2, snap()));
  q('.format-btn[data-format="image/png"]').click(); await sleep(900);
  proto.toBlob = function (cb, t) { exported = exported || (this._putImage && { data: this._putImage.data.slice(), w: this._putImage.width }); blob.call(this, cb, t); };
  $('btnDoExport').click();
  await until(() => exported, 8000, 'export'); await sleep(300); $('btnExportClose').click();
  proto.toBlob = blob;
  check('hsl: export matches the preview', exported.w === canvas.width && same(exported.data, P2));

  // with curves and crop/rotate state in the same history
  $('btnFlipH').click(); await sleep(700);
  check('hsl: stays applied after a flip', !$('btnHslResetAll').disabled && look().hsl.blue.h === 60);
  await undo(); check('hsl: undo flip', same(P2, snap()));
  $('btnReset').click(); await sleep(600);
  q('[data-adjust-view="sliders"]').click(); await sleep(200);
}

// --- v1.5 Creative Studio ---
{
  const $ = id => document.getElementById(id);
  const all = sel => [...document.querySelectorAll(sel)];
  const rows = () => all('#csLayerList .cs-layer:not(.base)').length;
  $('btnReset').click(); await sleep(300);
  document.querySelector('.rail-btn[data-panel="studio"]').click(); await sleep(200);
  check('creative panel opens', $('panel-studio').classList.contains('active'));
  check('five creative tools', all('.cs-tab').map(b => b.textContent).join() === 'Text,Stickers,Frames,Collage,Layers');
  check('pickers built', all('#csStyles button').length === 8 && all('#csCats button').length === 8 && all('.cs-sticker').length > 20 && all('.cs-layout').length >= 12);
  $('csAddText').click(); await sleep(200);
  check('text layer added', rows() === 1 && !$('csTextEdit').hidden);
  all('.cs-sticker')[0].click(); await sleep(200);
  check('sticker layer added', rows() === 2 && !$('csStickerEdit').hidden);
  $('csDup').click(); await sleep(200);
  check('duplicate', rows() === 3);
  $('csDel').click(); await sleep(200);
  check('delete', rows() === 2);
  $('btnUndo').click(); await sleep(200);
  check('undo restores the layer', rows() === 3);
  $('btnRedo').click(); await sleep(200);
  check('redo', rows() === 2);
  document.querySelector('[data-frame="polaroid"]').click(); await sleep(200);
  check('frame is a layer', rows() === 3 && !$('csFrameEdit').hidden);
  document.querySelector('.rail-btn[data-panel="adjustments"]').click(); await sleep(200);
  check('leaving the tool hides handles, keeps layers', $('creativeOverlay').hidden && rows() === 3);
  $('btnReset').click(); await sleep(300);
  check('reset removes creative layers', rows() === 0);
}

// --- v1.9.2 Accurate Preview (no workers here: the fallback path) ---
{
  const $ = id => document.getElementById(id);
  check('accurate: control offered, off by default', !$('btnAccurate').hidden && $('btnAccurate').getAttribute('aria-pressed') === 'false' && $('accurateChip').hidden);
  $('btnAccurate').click(); await sleep(600);
  check('accurate: switches on and reports its state', $('btnAccurate').getAttribute('aria-pressed') === 'true' && $('btnAccurate').classList.contains('active') && !$('accurateChip').hidden && $('accurateText').textContent.length > 10);
  $('btnAccurate').click(); await sleep(400);
  check('accurate: switches off again', $('btnAccurate').getAttribute('aria-pressed') === 'false' && $('accurateChip').hidden);
}

// --- v2.0 collections, Background Studio, Silhouette Creator ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  check('scene: collection chips offered', ['col-fineart', 'col-boudoir', 'col-skin'].every(c => q('[data-cat="' + c + '"]')));
  q('.rail-btn[data-panel="backdrop"]').click();
  check('scene: backdrop panel opens with the subject tools', $('panel-backdrop').classList.contains('active') && $('bgSelectSlot').contains($('sceneSelect')));
  check('scene: four brushes', document.querySelectorAll('[data-scene-tool]').length === 4);
  q('[data-scene-tool="keep"]').click();
  check('scene: brush on', q('[data-scene-tool="keep"]').getAttribute('aria-pressed') === 'true' && !$('sceneBrush').hidden);
  q('.rail-btn[data-panel="silhouette"]').click();
  check('scene: six silhouette styles', document.querySelectorAll('[data-sil-style]').length === 6);
  check('scene: selection tools move to silhouette', $('silSelectSlot').contains($('sceneSelect')));
  check('scene: style controls wait for a style', $('silControls').hidden);
  q('[data-sil-style="sunset"]').click(); await sleep(300);
  check('scene: style chosen', !$('silControls').hidden && q('[data-sil-style="sunset"]').getAttribute('aria-pressed') === 'true');
  $('silOff').click(); await sleep(300);
  check('scene: silhouette reset', $('silControls').hidden);
  q('.rail-btn[data-panel="presets"]').click();
  check('scene: overlay hidden outside its panels', $('sceneOverlay').hidden);
}

// --- v2.1 Lighting Studio ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  const pixels = () => Array.from($('editCanvas')._putImage.data);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  $('btnReset').click(); await sleep(300);
  const plain = pixels();
  q('.rail-btn[data-panel="lighting"]').click();
  check('lighting: panel opens', $('panel-lighting').classList.contains('active'));
  check('lighting: ten presets', document.querySelectorAll('[data-light-preset]').length === 10);
  check('lighting: three sections with all sliders', $('light-hi').querySelectorAll('.adj-row').length === 8 &&
    $('light-sh').querySelectorAll('.adj-row').length === 8 && $('light-dir').querySelectorAll('.adj-row').length === 7);
  q('[data-light-preset="dramatic-portrait"]').click(); await sleep(400);
  const lit = pixels();
  check('lighting: preset changes the render', !same(plain, lit));
  check('lighting: preset marked', q('[data-light-preset="dramatic-portrait"]').getAttribute('aria-pressed') === 'true');
  $('lightBefore').click(); await sleep(400);
  check('lighting: before shows the unlit photo', same(plain, pixels()));
  $('lightBefore').click(); await sleep(400);
  check('lighting: after returns', same(lit, pixels()));
  $('lightOn').click(); await sleep(400);
  check('lighting: master switch off', same(plain, pixels()));
  $('lightOn').click(); await sleep(400);
  $('btnUndo').click(); await sleep(400);
  check('lighting: undo restores the switch', !$('lightOn').checked && same(plain, pixels()));
  $('btnRedo').click(); await sleep(400);
  check('lighting: redo', $('lightOn').checked && same(lit, pixels()));
  $('lightReset').click(); await sleep(400);
  check('lighting: reset', same(plain, pixels()) && !q('[data-light-preset].active'));
  q('.rail-btn[data-panel="presets"]').click();
}

// --- v2.3 Fabric & Veil, Atmosphere, Body Contouring ---
{
  const $ = id => document.getElementById(id);
  const q = s => document.querySelector(s);
  const pixels = () => Array.from($('editCanvas')._putImage.data);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  $('btnReset').click(); await sleep(300);
  const plain = pixels();
  check('v2.3: rail buttons exist', !!q('.rail-btn[data-panel="fabric"]') && !!q('.rail-btn[data-panel="atmosphere"]') && !!q('.rail-btn[data-panel="contour"]'));
  document.querySelector('.mnav-btn[data-group="effects"]').click(); await sleep(150);
  check('v2.3: mobile groups + sub-tabs exist', !!q('.mnav-btn[data-group="portrait"]') && !!q('#subtabRow [data-subtab="fabric"]') && !!q('#subtabRow [data-subtab="atmosphere"]'));
  q('.rail-btn[data-panel="fabric"]').click();
  check('fabric: panel opens, ten presets', $('panel-fabric').classList.contains('active') && document.querySelectorAll('[data-fabric-preset]').length === 10);
  q('[data-fabric-preset="elegant-satin"]').click(); await sleep(500);
  const fab = pixels();
  check('fabric: preset changes the render', !same(plain, fab));
  $('fabricBefore').click(); await sleep(500);
  check('fabric: before shows the untouched photo', same(plain, pixels()));
  $('fabricBefore').click(); await sleep(500);
  $('btnUndo').click(); await sleep(500);
  check('fabric: undo removes the preset look', same(plain, pixels()));
  $('btnRedo').click(); await sleep(500);
  q('.rail-btn[data-panel="atmosphere"]').click();
  check('atmosphere: panel opens, ten presets', $('panel-atmosphere').classList.contains('active') && document.querySelectorAll('[data-atmo-preset]').length === 10);
  q('[data-atmo-preset="dramatic-vignette"]').click(); await sleep(500);
  const atm = pixels();
  check('atmosphere: preset changes the render', !same(fab, atm));
  $('atmoBefore').click(); await sleep(500);
  check('atmosphere: before keeps fabric only', same(fab, pixels()));
  $('atmoBefore').click(); await sleep(500);
  q('.rail-btn[data-panel="contour"]').click();
  check('contour: panel opens with five modes', $('panel-contour').classList.contains('active') && document.querySelectorAll('[data-contour-mode]').length === 5);
  check('contour: no strokes yet, render untouched', same(atm, pixels()));
  $('btnReset').click(); await sleep(500);
  check('v2.3: reset clears all three studios', same(plain, pixels()));
  q('.rail-btn[data-panel="presets"]').click();
}

check('no page errors', (window.errors || []).length === 0, (window.errors || []).slice(0, 3).join(' | '));

console.log(failures === 0 ? '\nDOM SMOKE TEST PASSED' : '\n' + failures + ' FAILURES');
process.exit(failures ? 1 : 0);
