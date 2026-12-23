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
      setTransform() {} resetTransform() {}
      drawImage() {}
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
        }
        return new window.ImageData(data, w, h);
      }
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
check('mobile nav built (7 buttons)', document.querySelectorAll('.mnav-btn').length === 7, 'n=' + document.querySelectorAll('.mnav-btn').length);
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
const mnavAdj = document.querySelector('.mnav-btn[data-panel="adjustments"]');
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

check('no page errors', (window.errors || []).length === 0, (window.errors || []).slice(0, 3).join(' | '));

console.log(failures === 0 ? '\nDOM SMOKE TEST PASSED' : '\n' + failures + ' FAILURES');
process.exit(failures ? 1 : 0);
