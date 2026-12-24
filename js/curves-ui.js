/* Prism Photo Editor — RGB curve editor inside the Adjust panel (v1.6).
   UI only: the curve maths lives in curves.js. */
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var PAD = 8, SPAN = 255 + PAD * 2;     // must match the viewBox in index.html
  var DOUBLE_TAP = 350;

  function init(app) {
    var C = global.PhotoCurves, $ = app.$, state = app.state;
    var graph = $('curveGraph'), inBox = $('curveIn'), outBox = $('curveOut');
    var channel = 'rgb', sel = -1, drag = null, lastTap = null;

    function points() { return state.curves[channel]; }
    /* the curve set is replaced, never edited in place: history keeps old ones */
    function setPoints(pts) {
      var next = C.copy(state.curves);
      next[channel] = pts;
      state.curves = next;
    }
    function changed() {
      app.requestRender();
      app.updateStatus();
      draw();
    }
    /* one action, one undo step */
    function edit(fn) {
      var before = app.snapshot();
      fn();
      app.commitIfChanged(before);
      changed();
    }
    function need() {
      if (state.image) return true;
      app.toast('Open a photo first — or load the sample.');
      return false;
    }

    /* ---------------- drawing ---------------- */
    function pathFor(pts) {
      var f = C.evaluator(pts), d = '', x;
      for (x = 0; x <= 255; x += 3) d += (x ? 'L' : 'M') + x + ' ' + (255 - f(x)).toFixed(1);
      return d;
    }
    function draw() {
      var pts = points();
      if (sel >= pts.length) sel = -1;
      graph.setAttribute('data-channel', channel);
      $('curveLine').setAttribute('d', pathFor(pts));
      var others = $('curveOthers');
      others.textContent = '';
      C.CHANNELS.forEach(function (c) {
        var modified = !C.isStraight(state.curves[c]);
        var tab = document.querySelector('[data-curve="' + c + '"]');
        tab.classList.toggle('active', c === channel);
        tab.classList.toggle('modified', modified);
        tab.setAttribute('aria-pressed', String(c === channel));
        if (c === channel || !modified) return;
        var p = document.createElementNS(NS, 'path');
        p.setAttribute('d', pathFor(state.curves[c]));
        p.setAttribute('class', 'curve-ghost ' + c);
        others.appendChild(p);
      });
      var host = $('curvePoints');
      host.textContent = '';
      pts.forEach(function (pt, i) {
        var c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', pt[0]);
        c.setAttribute('cy', 255 - pt[1]);
        c.setAttribute('r', i === sel ? 8 : 6);
        c.setAttribute('class', 'curve-point' + (i === sel ? ' selected' : ''));
        host.appendChild(c);
      });
      var p = sel >= 0 ? pts[sel] : null;
      inBox.value = p ? p[0] : '';
      outBox.value = p ? p[1] : '';
      inBox.disabled = outBox.disabled = !p;
      $('btnCurveDelete').disabled = !(sel > 0 && sel < pts.length - 1);
      $('btnCurveResetChannel').disabled = C.isStraight(pts);
      $('btnCurveResetAll').disabled = !C.isActive(state.curves);
    }

    /* ---------------- pointer ---------------- */
    function toCurve(e) {
      var r = graph.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) / r.width * SPAN - PAD,
        y: 255 - ((e.clientY - r.top) / r.height * SPAN - PAD),
        unit: r.width / SPAN               // screen pixels per level
      };
    }
    function nearest(p, radiusPx) {
      var best = -1, bestD = radiusPx;
      points().forEach(function (pt, i) {
        var d = Math.hypot(pt[0] - p.x, pt[1] - p.y) * p.unit;
        if (d <= bestD) { best = i; bestD = d; }
      });
      return best;
    }
    function remove(i) {
      if (i <= 0 || i >= points().length - 1) { app.toast('The end points of a curve stay.'); return; }
      edit(function () { setPoints(C.removePoint(points(), i)); sel = -1; });
    }
    graph.addEventListener('pointerdown', function (e) {
      if (drag || (e.button && e.button > 0) || !need()) return;
      e.preventDefault();
      try { graph.focus({ preventScroll: true }); } catch (x) { /* focus is a convenience */ }
      var p = toCurve(e), hit = nearest(p, e.pointerType === 'touch' ? 24 : 12);
      var now = e.timeStamp;      // when the tap happened, not when a busy page got to it
      // double tap or double click on a point removes it
      if (hit >= 0 && lastTap && lastTap.channel === channel && lastTap.index === hit && now - lastTap.time < DOUBLE_TAP) {
        lastTap = null;
        remove(hit);
        return;
      }
      var before = app.snapshot(), grab = [0, 0];
      if (hit >= 0) {
        sel = hit;
        grab = [points()[hit][0] - p.x, points()[hit][1] - p.y];   // no jump on touch
      } else {
        var added = C.addPoint(points(), p.x, p.y);
        if (added.index < 0) { app.toast('A curve can have ' + C.MAX_POINTS + ' points.'); return; }
        sel = added.index;
        setPoints(added.points);
      }
      drag = { id: e.pointerId, before: before, grab: grab, moved: false, x: e.clientX, y: e.clientY, onPoint: hit >= 0 };
      try { graph.setPointerCapture(e.pointerId); } catch (x) { /* window listeners cover it */ }
      changed();
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      // a tap that wobbles must not move the point
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
      drag.moved = true;
      var p = toCurve(e);
      setPoints(C.movePoint(points(), sel, p.x + drag.grab[0], p.y + drag.grab[1]));
      changed();
    });
    window.addEventListener('pointerup', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      lastTap = !drag.moved && drag.onPoint ? { channel: channel, index: sel, time: e.timeStamp } : null;
      flush();
    });
    /* the browser took the gesture away (scroll, call, …): put the curve back */
    window.addEventListener('pointercancel', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var before = drag.before;
      drag = null;
      state.curves = C.copy(before.curves);
      sel = -1;
      changed();
    });
    /* end a drag, keeping what it did as one undo step */
    function flush() {
      if (!drag) return;
      var before = drag.before;
      drag = null;
      app.commitIfChanged(before);
      changed();
    }

    /* ---------------- keyboard and buttons ---------------- */
    graph.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey || sel < 0 || drag) return;
      var step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (step) {
        var k = e.shiftKey ? 10 : 1, pt = points()[sel];
        edit(function () { setPoints(C.movePoint(points(), sel, pt[0] + step[0] * k, pt[1] + step[1] * k)); });
      } else if (e.key === 'Delete' || e.key === 'Backspace') remove(sel);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    function typed() {
      var p = points()[sel];
      if (!p) return;
      var x = parseFloat(inBox.value), y = parseFloat(outBox.value);
      edit(function () { setPoints(C.movePoint(points(), sel, isNaN(x) ? p[0] : x, isNaN(y) ? p[1] : y)); });
    }
    inBox.addEventListener('change', typed);
    outBox.addEventListener('change', typed);
    document.querySelectorAll('[data-curve]').forEach(function (b) {
      b.addEventListener('click', function () {
        flush();
        channel = b.dataset.curve;
        sel = -1;
        draw();
      });
    });
    $('btnCurveDelete').addEventListener('click', function () { if (sel >= 0) remove(sel); });
    $('btnCurveResetChannel').addEventListener('click', function () {
      if (!need()) return;
      edit(function () { setPoints(C.identity().rgb); sel = -1; });
    });
    $('btnCurveResetAll').addEventListener('click', function () {
      if (!need()) return;
      edit(function () { state.curves = C.identity(); sel = -1; });
      app.toast('Curves reset (Undo brings them back)');
    });

    /* ---------------- Sliders | Curves | HSL switch ---------------- */
    function view(name) {
      flush();
      document.querySelectorAll('[data-adjust-view]').forEach(function (b) {
        var on = b.dataset.adjustView === name;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      $('adjustGroups').hidden = name !== 'sliders';
      $('btnResetAdjust').hidden = name !== 'sliders';
      $('curvesView').hidden = name !== 'curves';
      if ($('hslView')) $('hslView').hidden = name !== 'hsl';
      app.viewChanged();
      // on a phone, bring the channel tabs and graph into the short sheet together
      var tabs = name === 'hsl' ? $('hslChips') : document.querySelector('.curve-channels');
      if (name !== 'sliders' && tabs.scrollIntoView && window.matchMedia &&
          window.matchMedia('(max-width:1024px) and (max-aspect-ratio:13/10), (max-width:559px)').matches) {
        tabs.scrollIntoView({ block: 'start' });
      }
      draw();
    }
    document.querySelectorAll('[data-adjust-view]').forEach(function (b) {
      b.addEventListener('click', function () { view(b.dataset.adjustView); });
    });
    // shown only once it works (an older cached app.js never gets this far)
    $('adjustTabs').hidden = false;
    draw();

    return {
      sync: draw, flush: flush,
      /* undo, redo or a new photo replaced the curves: forget the gesture */
      cancel: function () { drag = null; lastTap = null; sel = -1; }
    };
  }

  global.PrismCurvesUI = { init: init };
})(window);
