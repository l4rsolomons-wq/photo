'use strict';
/* v1.9.1 — the preview (which caches the smoothing) and the export (which does
   not) must produce the same pixels from the same input. */
require('../js/presets.js');
require('../js/looks.js');
require('../js/engine.js');
const E = globalThis.PhotoEngine, PP = globalThis.PhotoPresets;

let failed = 0, passed = 0;
const check = (name, ok, extra) => {
  if (ok) passed++; else { failed++; console.log('FAIL: ' + name, extra === undefined ? '' : extra); }
};
function photo(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, n = ((x * 37 + y * 91 + x * y) % 47) - 23;   // texture for the filter to work on
    data[i] = (x * 255 / w) + n; data[i + 1] = (y * 255 / h) - n; data[i + 2] = 128 + n * 3; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const differing = (a, b) => { let n = 0; for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) n++; return n; };
const render = (src, id, strength, opts) => {
  const p = PP.get(id), fx = E.stageFx(src, p.fx, strength / 100, {}, opts);
  return E.stageAdjust(fx, E.buildParams(p, strength / 100, E.defaultParams(), {}));
};
const painted = PP.PRESETS.filter(p => p.fx && p.fx.bilateral > 0).map(p => p.id);
check('the smoothing presets are covered', painted.length >= 37 && painted.includes('oil-painting'), painted.length);

/* every smoothing preset, one cache shared in browsing order, as in the app */
{
  const src = photo(120, 80), cache = {};
  const bad = ['oil-painting', ...painted].filter(id => differing(
    render(src, id, 100, { smoothCache: cache, smoothKey: 'k' }), render(src, id, 100)));
  check('preview equals export after browsing through presets', bad.length === 0, bad);
}

/* Oil Painting: sizes, shapes and strengths, including very large frames */
{
  for (const [w, h] of [[97, 61], [64, 200], [300, 100], [1600, 1600], [2000, 1400]]) {
    const src = photo(w, h), cache = {};
    for (const s of (w * h > 1e6 ? [100] : [0, 25, 60, 100])) {
      const a = render(src, 'oil-painting', s, { smoothCache: cache, smoothKey: 'k' });
      check('oil painting ' + w + 'x' + h + ' at ' + s + '%', differing(a, render(src, 'oil-painting', s)) === 0);
    }
  }
}

/* no size or caller may cut the number of passes */
{
  const src = photo(2000, 1400);           // over the old 2.5 MP cut-off
  const fx = { bilateral: 1 };
  const two = E.bilateral(src.data, 2000, 1400, 2), got = E.stageFx(src, fx, 1, {}, { large: true });
  check('large frames get both passes', differing({ data: two }, got) === 0);
  check('the second pass matters', differing({ data: E.bilateral(src.data, 2000, 1400, 1) }, got) > 1000);
}

console.log('\n' + passed + '/' + (passed + failed) + ' consistency checks passed');
process.exit(failed ? 1 : 0);
