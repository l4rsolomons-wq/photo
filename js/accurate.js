/* Prism Photo Editor — Accurate Preview mode (v1.9.2).
   Off by default. When on, the normal preview is drawn first as usual; once
   editing pauses, the photo is rendered at full resolution in a worker and the
   scaled-down result replaces it. Any change terminates that worker, so an old
   render can never land on top of a newer edit.

   The page tells this module what is on screen:
     pending(key)  the edit changed; a render for another key is obsolete
     settled(key)  the normal preview for this key is on screen
     redrawn()     the screen photo was just overwritten by a normal render */
(function (global) {
  'use strict';

  var PAUSE = 600;          // quiet time before a full render starts (ms)
  var WATCHDOG = 240000;    // give up on a render after this long (ms)

  /* Most pixels we try to render: several copies are in memory at once. */
  function pixelLimit(env) {
    if (env.memory && env.memory <= 2) return 12e6;
    if (env.phone) return 16e6;
    return 32e6;
  }

  /* host: available(), describe() -> {key, outW, outH, srcW, srcH, target}|null,
     input() -> {pixels, job}, show(img), restore(), status(state, text), env(),
     createWorker() */
  function controller(host) {
    var on = false, worker = null, timer = null, watchdog = null;
    var wanted = null, shown = null, failed = null, cache = null;

    function stop() {
      clearTimeout(timer); clearTimeout(watchdog);
      timer = watchdog = null;
      if (worker) { worker.onmessage = worker.onerror = null; worker.terminate(); worker = null; }
      wanted = null;
    }
    function size(d) { return d.outW + ' \u00d7 ' + d.outH; }
    function giveUp(key) {
      stop();
      failed = key;
      host.status('failed', 'Accurate preview could not be rendered. Showing the normal preview; export is not affected.');
    }
    function show(d, img) {
      shown = d.key;
      host.show(img);
      host.status('done', 'Accurate preview \u00b7 rendered at ' + size(d));
    }
    function start() {
      timer = null;
      var d = host.describe();
      if (!on || !d || d.key !== wanted) return;
      var key = d.key;
      try {
        var w = worker = host.createWorker();
        var input = host.input();
        w.onmessage = function (e) {
          if (w !== worker) return;
          var msg = e.data || {};
          if (msg.error || !msg.data) { giveUp(key); return; }
          stop();                           // frees the worker's memory
          cache = { key: key, img: { data: new Uint8ClampedArray(msg.data), width: msg.width, height: msg.height } };
          show(d, cache.img);
        };
        w.onerror = function (e) {
          if (e && e.preventDefault) e.preventDefault();
          if (w === worker) giveUp(key);
        };
        watchdog = setTimeout(function () { giveUp(key); }, WATCHDOG);
        w.postMessage({
          data: input.pixels.data.buffer, width: input.pixels.width, height: input.pixels.height,
          job: input.job, target: d.target
        }, [input.pixels.data.buffer]);
      } catch (err) {                        // usually out of memory
        giveUp(key);
      }
    }
    function settled(key) {
      if (!on) return;
      var d = host.describe();
      if (!d || d.key !== key) { stop(); host.status('off', ''); return; }
      if (shown === key) { if (!worker && !timer) host.status('done', 'Accurate preview \u00b7 rendered at ' + size(d)); return; }
      if (wanted === key && (worker || timer)) return;
      stop();
      if (cache && cache.key === key) { show(d, cache.img); return; }
      if (d.target.w === d.outW && d.target.h === d.outH) {
        host.status('done', 'Accurate preview \u00b7 this photo already previews at full resolution');
        return;
      }
      if (failed === key) {
        host.status('failed', 'Accurate preview could not be rendered. Showing the normal preview; export is not affected.');
        return;
      }
      if (!host.available()) {
        host.status('failed', 'Accurate preview is not available in this browser. Export is not affected.');
        return;
      }
      if (Math.max(d.outW * d.outH, d.srcW * d.srcH) > pixelLimit(host.env())) {
        host.status('limit', 'This photo is too large for Accurate Preview on this device. Showing the normal preview; export is not affected.');
        return;
      }
      wanted = key;
      host.status('busy', 'Rendering accurate preview at ' + size(d) + '\u2026 large photos take longer');
      timer = setTimeout(start, PAUSE);
    }

    return {
      settled: settled,
      pending: function (key) {
        if (!on || wanted === key) return;
        var busy = !!(worker || timer);
        stop();
        if (busy || shown !== key) host.status('busy', 'Updating preview\u2026');
      },
      redrawn: function () { shown = null; },
      suspend: function () { stop(); if (on) host.status('off', ''); },
      isOn: function () { return on; },
      set: function (value) {
        if (!!value === on) return;
        on = !!value;
        stop();
        failed = null;
        if (!on) {
          cache = null;
          host.status('off', '');
          if (shown !== null) { shown = null; host.restore(); }
        }
      }
    };
  }

  global.PrismAccurate = { controller: controller, pixelLimit: pixelLimit, PAUSE: PAUSE };
})(typeof window !== 'undefined' ? window : globalThis);
