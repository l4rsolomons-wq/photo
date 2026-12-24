'use strict';
/* v1.9.2 — Accurate Preview: the controller (stale renders, fallbacks, size
   limit) with a fake page, and the worker against the shared pipeline. */
const fs = require('fs'), path = require('path'), vm = require('vm');
['presets', 'looks', 'engine', 'enhance', 'resize', 'dodgeburn', 'skin', 'retouch', 'curves', 'hsl', 'pipeline', 'accurate']
  .forEach(n => require('../js/' + n + '.js'));
const g = globalThis, A = g.PrismAccurate;

let failed = 0, passed = 0;
const check = (name, ok, extra) => {
  if (ok) passed++; else { failed++; console.log('FAIL: ' + name, extra === undefined ? '' : extra); }
};

/* timers that run only when the test says so */
let timers = [], nextId = 1;
const realSet = g.setTimeout, realClear = g.clearTimeout;
g.setTimeout = (fn, ms) => { timers.push({ id: nextId, fn, ms }); return nextId++; };
g.clearTimeout = id => { timers = timers.filter(t => t.id !== id); };
const tick = ms => { const due = timers.filter(t => t.ms <= ms); timers = timers.filter(t => t.ms > ms); due.forEach(t => t.fn()); };

function rig(over = {}) {
  const r = { key: 'A', out: [4000, 3000], target: [1280, 960], workers: [], shown: [], status: [], restored: 0, available: true, env: {}, visible: true };
  Object.assign(r, over);
  r.c = A.controller({
    available: () => r.available,
    env: () => r.env,
    describe: () => r.visible ? { key: r.key, outW: r.out[0], outH: r.out[1], srcW: r.out[0], srcH: r.out[1], target: { w: r.target[0], h: r.target[1] } } : null,
    input: () => { if (r.inputError) throw new RangeError('Array buffer allocation failed'); return { pixels: { data: new Uint8ClampedArray(4), width: 1, height: 1 }, job: { key: r.key } }; },
    createWorker: () => {
      const w = { terminated: false, sent: null, postMessage(m) { this.sent = m; }, terminate() { this.terminated = true; } };
      r.workers.push(w); return w;
    },
    show: img => r.shown.push(img.data[0]),
    restore: () => r.restored++,
    status: (kind, text) => r.status.push([kind, text])
  });
  r.last = () => r.status[r.status.length - 1] || ['', ''];
  r.reply = (w, value) => w.onmessage && w.onmessage({ data: { data: new Uint8ClampedArray([value, 0, 0, 255]).buffer, width: 1, height: 1 } });
  return r;
}

{ // off by default
  const r = rig(); r.c.pending('A'); r.c.settled('A'); tick(1e9);
  check('off by default: nothing runs, nothing is said', !r.c.isOn() && !r.workers.length && !r.status.length);
}
{ // normal flow, then a change during the render
  const r = rig(); r.c.set(true); r.c.settled('A');
  check('waits for a pause before rendering', r.workers.length === 0 && r.last()[0] === 'busy');
  r.c.settled('A'); tick(A.PAUSE);
  check('one worker for one key', r.workers.length === 1 && r.workers[0].sent.job.key === 'A');
  const stale = r.workers[0], late = stale.onmessage;
  r.key = 'B'; r.c.pending('B');
  check('a change terminates the running render', stale.terminated && r.last()[0] === 'busy');
  late({ data: { data: new Uint8ClampedArray([7, 0, 0, 255]).buffer, width: 1, height: 1 } });
  check('a late answer from a terminated worker is ignored', r.shown.length === 0);
  r.c.redrawn(); r.c.settled('B'); tick(A.PAUSE); r.reply(r.workers[1], 2);
  check('the newest edit is shown', r.shown.join() === '2' && r.last()[0] === 'done' && r.workers[1].terminated);
  r.c.settled('B'); tick(1e9);
  check('no second render for what is already shown', r.workers.length === 2 && r.shown.length === 1);
  r.c.redrawn(); r.c.settled('B');
  check('redrawn by the normal preview: restored from the last result', r.shown.join() === '2,2' && r.workers.length === 2);
  r.c.set(false);
  check('switching off brings back the normal preview', r.restored === 1 && r.last()[0] === 'off' && !r.c.isOn());
}
{ // rapid changes
  const r = rig(); r.c.set(true);
  for (let i = 0; i < 40; i++) { r.key = 'k' + i; r.c.pending(r.key); r.c.redrawn(); r.c.settled(r.key); }
  tick(A.PAUSE);
  check('forty quick changes start one render, for the last', r.workers.length === 1 && r.workers[0].sent.job.key === 'k39' && timers.length === 1);
  r.c.set(false);
  check('switching off during a render terminates it', r.workers[0].terminated && r.restored === 0 && timers.length === 0);
}
{ // the normal preview is still on its way
  const r = rig(); r.c.set(true); r.c.settled('A'); r.key = 'B'; r.c.pending('B'); tick(1e9);
  check('nothing starts while the normal preview is pending', r.workers.length === 0);
  r.visible = false; r.c.settled('B');
  check('crop mode or a live stroke: nothing starts, no status', r.workers.length === 0 && r.last()[0] === 'off');
}
{ // fallbacks
  const fail = (name, r, act) => {
    r.c.set(true); r.c.settled('A'); act && act(); 
    check(name + ': keeps the preview and says why', r.last()[0] === 'failed' && !r.shown.length && /export is not affected/i.test(r.last()[1]), r.last());
    const n = r.workers.length; r.c.settled('A'); tick(A.PAUSE);
    check(name + ': no retry loop', r.workers.length === n);
  };
  let r = rig(); fail('worker error', r, () => { tick(A.PAUSE); r.workers[0].onerror({ preventDefault() {} }); });
  r = rig(); fail('error reply', r, () => { tick(A.PAUSE); r.workers[0].onmessage({ data: { error: 'boom' } }); });
  r = rig({ inputError: true }); fail('out of memory on the page', r, () => tick(A.PAUSE));
  r = rig(); fail('render that never answers', r, () => { tick(A.PAUSE); tick(1e9); });
  check('a hung worker is terminated', r.workers[0].terminated);
  r = rig({ available: false }); r.c.set(true); r.c.settled('A');
  check('no worker support: says so', r.last()[0] === 'failed' && !r.workers.length);
}
{ // size limit
  check('limits by device', A.pixelLimit({ memory: 8 }) === 32e6 && A.pixelLimit({ memory: 8, phone: true }) === 16e6 && A.pixelLimit({ memory: 2 }) === 12e6 && A.pixelLimit({}) === 32e6);
  const r = rig({ out: [6000, 4000], env: { phone: true } }); r.c.set(true); r.c.settled('A'); tick(1e9);
  check('24 MP on a phone: not attempted, preview kept', r.last()[0] === 'limit' && !r.workers.length && !r.shown.length);
  const d = rig({ out: [6000, 4000], env: { memory: 4 } }); d.c.set(true); d.c.settled('A'); tick(A.PAUSE);
  check('24 MP on a computer: attempted', d.workers.length === 1);
  const s = rig({ out: [800, 600], target: [800, 600] }); s.c.set(true); s.c.settled('A'); tick(1e9);
  check('a photo already at full resolution is not rendered twice', s.last()[0] === 'done' && !s.workers.length);
}
g.setTimeout = realSet; g.clearTimeout = realClear;

/* the worker runs the pipeline and scales the result */
{
  const root = path.join(__dirname, '..', 'js');
  const ctx = { console, Math, Uint8ClampedArray, Float32Array, Float64Array, Int32Array, Int8Array, Uint8Array, Uint16Array, Uint32Array };
  ctx.globalThis = ctx; vm.createContext(ctx);
  ctx.importScripts = (...files) => files.forEach(f => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  let reply = null; ctx.postMessage = m => { reply = m; };
  ctx.importScripts('accurate-worker.js');

  const w = 120, h = 80, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? 255 : (i * 31 + (i >> 9) * 17) % 256;
  const hsl = g.PhotoHSL.identity(); hsl.red.s = 40;
  const job = () => ({
    lay: { outW: w, outH: h, sx: 0, sy: 0, sw: w, sh: h, dx: 0, dy: 0, dw: w, dh: h },
    resized: false, bg: null, resample: 'high', enhance: null,
    preset: g.PhotoPresets.get('oil-painting'), strength: 100, fx: {}, manual: g.PhotoEngine.defaultParams(),
    curves: g.PhotoCurves.identity(), hsl, retouch: g.PhotoRetouch.empty(),
    source: { w, h }, geometry: { rotation: 0, flipH: false, flipV: false, crop: null }
  });
  const send = target => { ctx.onmessage({ data: { data: data.slice().buffer, width: w, height: h, job: job(), target } }); return reply; };
  const full = g.PhotoPipeline.render({ data: data.slice(), width: w, height: h }, job());
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const whole = send({ w, h });
  check('worker output is the pipeline output', !whole.error && same(new Uint8ClampedArray(whole.data), full.data), whole.error);
  const small = send({ w: 60, h: 40 });
  const expect = g.PhotoResize.resample(full, { sx: 0, sy: 0, sw: w, sh: h }, 60, 40, 'balanced');
  check('scaled result is that picture, scaled', small.width === 60 && small.height === 40 && same(new Uint8ClampedArray(small.data), expect.data));
  ctx.onmessage({ data: {} });
  check('a broken job is reported, not thrown', typeof reply.error === 'string');
}

console.log('\n' + passed + '/' + (passed + failed) + ' accurate preview checks passed');
process.exit(failed ? 1 : 0);
