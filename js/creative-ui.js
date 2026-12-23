/* Prism Photo Editor — Creative Studio panel, selection overlay and pointer
   handling (v1.5). UI only: drawing and geometry live in creative.js, the
   rendering pipeline in app.js. */
(function (global) {
  'use strict';

  var ASSET_MAX = 2048;          // longest side kept for a collage photo

  function init(app) {
    var PC = global.PhotoCreative;
    var $ = app.$, state = app.state;
    var overlay = $('creativeOverlay');
    var ctx = overlay.getContext('2d');

    var active = false, tab = 'text', selId = null, cellIndex = 0, category = 'shapes';
    var drag = null, pending = null, guides = [], pickTarget = -1, renaming = null;
    var assets = {}, assetSeq = 0, uid = 0, listSig = '';
    var spriteCache = {};

    function creative() { return state.creative; }
    function collage() { return creative().collage; }
    function layers() { return creative().layers; }
    function find(id) {
      var list = layers();
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    }
    function selected() { return selId ? find(selId) : null; }
    function selectedText() { var l = selected(); return l && l.type === 'text' ? l : null; }
    function selectedSticker() { var l = selected(); return l && l.type === 'sticker' ? l : null; }
    function frameLayer() { return layers().filter(function (l) { return l.type === 'frame'; })[0] || null; }
    function newId() { return 'c' + Date.now().toString(36) + (uid++); }
    function need() {
      if (state.image) return true;
      app.toast('Open a photo first — or start a collage.');
      return false;
    }

    /* ---------------- history ----------------
       Buttons make one undo step each; typing and colour picking make one
       step per visit to the field. */
    function flush() {
      if (!pending) return;
      var before = pending;
      pending = null;
      app.commitIfChanged(before);
    }
    function begin() { if (!pending) pending = app.snapshot(); }
    function edit(fn) {
      flush();
      var before = app.snapshot();
      fn();
      app.commitIfChanged(before);
      changed();
    }
    function changed() {
      app.requestRender();
      app.syncSliders();   // also calls sync()
      draw();
    }
    function live() { app.requestRender(); draw(); }

    /* ---------------- layers ---------------- */
    function uniqueName(base) {
      var names = layers().map(function (l) { return l.name; });
      var n = 1;
      while (names.indexOf(base + ' ' + n) >= 0) n++;
      return base + ' ' + n;
    }
    function select(id) {
      if (id !== selId) flush();
      selId = id;
      renaming = null;
      sync();
      draw();
    }
    function addLayer(layer) {
      edit(function () {
        layer.id = newId();
        layer.visible = true; layer.locked = false;
        // stickers and text go above the frame, a new frame goes beneath them
        if (layer.type === 'frame') creative().layers = [layer].concat(layers());
        else creative().layers = layers().concat([layer]);
      });
      select(layer.id);
    }
    /* new items are stepped down-right so they never hide each other exactly */
    function freeSpot(y) {
      var x = 0.5, n = 0;
      while (n < 8 && layers().some(function (l) { return l.type !== 'frame' && Math.abs(l.x - x) < 0.02 && Math.abs(l.y - y) < 0.02; })) {
        x += 0.05; y += 0.06; n++;
      }
      return [Math.min(0.95, x), Math.min(0.95, y)];
    }
    function addText(presetId) {
      if (!need()) return;
      var p = freeSpot(0.5);
      var layer = { type: 'text', name: uniqueName('Text'), x: p[0], y: p[1], rot: 0, opacity: 100 };
      var k;
      for (k in PC.TEXT_DEFAULTS) layer[k] = PC.TEXT_DEFAULTS[k];
      var pr = PC.TEXT_PRESETS.filter(function (s) { return s.id === presetId; })[0];
      if (pr) for (k in pr.style) layer[k] = pr.style[k];
      addLayer(layer);
    }
    function addSticker(id) {
      if (!need()) return;
      var st = PC.STICKER_BY_ID[id];
      var p = freeSpot(0.45);
      addLayer({ type: 'sticker', sticker: id, name: uniqueName(st.name), color: st.color, x: p[0], y: p[1], rot: 0, opacity: 100, size: 0.22, stretch: 1 });
    }
    function duplicate() {
      var l = selected();
      if (!l || l.type === 'frame') return;
      var copy = {};
      for (var k in l) copy[k] = l[k];
      copy.id = newId(); copy.name = l.name + ' copy'; copy.locked = false;
      copy.x = Math.min(0.97, l.x + 0.04); copy.y = Math.min(0.97, l.y + 0.04);
      edit(function () {
        var list = layers().slice();
        list.splice(list.indexOf(l) + 1, 0, copy);
        creative().layers = list;
      });
      select(copy.id);
    }
    function remove(id) {
      var l = find(id);
      if (!l) return;
      if (l.locked) { app.toast('Unlock “' + l.name + '” to delete it.'); return; }
      edit(function () { creative().layers = layers().filter(function (x) { return x !== l; }); });
      delete spriteCache[id];
      if (selId === id) select(null);
      app.toast('Deleted ' + l.name + ' (Undo brings it back)');
    }
    function move(how) {
      var l = selected();
      if (!l) return;
      var next = PC.reorder(layers(), l.id, how);
      if (next === layers()) return;
      edit(function () { creative().layers = next; });
    }
    function toggle(id, key) {
      var l = find(id);
      if (!l) return;
      edit(function () { l[key] = !l[key]; });
    }
    function setProp(key, value) {
      var l = selected();
      if (!l || l.locked || l[key] === value) return;
      edit(function () { l[key] = value; });
    }

    /* ---------------- frames ---------------- */
    function setFrameStyle(style) {
      if (!need()) return;
      var f = frameLayer();
      if (!style) { if (f) remove(f.id); return; }
      if (!f) { addLayer({ type: 'frame', name: 'Frame', frame: PC.frameDefaults(style) }); return; }
      if (f.locked) { app.toast('Unlock the frame layer to change it.'); return; }
      edit(function () {
        var next = PC.frameDefaults(style);
        next.keepSize = f.frame.keepSize;
        f.frame = next; f.visible = true;
      });
    }
    function frameSet(key, v) {
      var f = frameLayer();
      if (f && !f.locked) f.frame[key] = v;
    }

    /* ---------------- collage photos ---------------- */
    function addAsset(canvas) {
      var id = 'a' + (++assetSeq);
      assets[id] = canvas;
      return id;
    }
    /* forget photos that neither the collage nor any undo step still uses */
    function gc() {
      var used = {};
      function scan(c) {
        if (!c || !c.collage) return;
        c.collage.cells.forEach(function (cell) { if (cell.img) used[cell.img] = true; });
        if (c.collage.ret) scan(c.collage.ret.creative);
      }
      app.allSnapshots().forEach(function (s) { scan(s.creative); });
      scan(creative());
      Object.keys(assets).forEach(function (k) { if (!used[k]) delete assets[k]; });
    }
    function getImage(id) { return assets[id] || null; }
    function cellCount() { return collage() ? PC.layoutById(collage().layout).cells.length : 0; }

    function startCollage(layout) {
      if (collage()) { edit(function () { collage().layout = layout; }); cellIndex = Math.min(cellIndex, cellCount() - 1); sync(); draw(); return; }
      flush();
      var c = PC.newCollage(layout);
      gc();
      if (state.image && $('csUsePhoto').checked) {
        c.cells[0].img = addAsset(app.renderPhoto(ASSET_MAX));
      }
      cellIndex = c.cells[0].img ? 1 : 0;
      selId = null;
      app.enterCollage(c);
      sync(); draw();
      app.toast('Collage started — tap a cell to add a photo');
    }
    function closeCollage() {
      flush();
      if (app.closeCollage()) { selId = null; sync(); draw(); app.toast('Back to your photo (Undo returns to the collage)'); }
    }
    function pick(index) {
      pickTarget = index;
      var input = $('csFile');
      input.multiple = index < 0;
      input.click();
    }
    /* files go into the given cell, or into empty cells in order */
    function addFiles(files, index) {
      if (!collage()) return Promise.resolve();
      var list = Array.prototype.slice.call(files || []);
      var targets = [];
      if (index >= 0) { targets = [index]; list = list.slice(0, 1); }
      else {
        for (var i = 0; i < cellCount(); i++) if (!collage().cells[i].img) targets.push(i);
        if (!targets.length && list.length === 1) targets = [cellIndex];
      }
      var skipped = Math.max(0, list.length - targets.length);
      list = list.slice(0, targets.length);
      if (!list.length) { app.toast('All cells are filled — remove or replace a photo.'); return Promise.resolve(); }
      app.showBusy('Loading ' + (list.length > 1 ? list.length + ' photos' : 'photo') + '…');
      var loaded = [], failed = 0;
      // one at a time: decoding several large photos at once needs a lot of memory
      return list.reduce(function (chain, file) {
        return chain.then(function () {
          return app.loadImage(file, ASSET_MAX).then(function (c) { loaded.push(c); }, function () { failed++; });
        });
      }, Promise.resolve()).then(function () {
        app.hideBusy();
        if (!collage()) return;
        gc();                       // before the edit: its undo step still needs the old photos
        if (loaded.length) {
          edit(function () {
            loaded.forEach(function (canvas, n) {
              var cell = PC.newCell();
              cell.bg = collage().cells[targets[n]].bg;
              cell.img = addAsset(canvas);
              collage().cells = collage().cells.slice();
              collage().cells[targets[n]] = cell;
            });
          });
          cellIndex = targets[loaded.length - 1];
          sync(); draw();
        }
        if (failed) app.toast('Could not read ' + failed + ' file(s). Use JPEG, PNG, WebP or BMP.');
        else if (skipped) app.toast(skipped + ' photo(s) left over — this layout has no more empty cells.');
      });
    }
    function currentCell() { return collage() ? collage().cells[cellIndex] : null; }
    function removePhoto() {
      var cell = currentCell();
      if (!cell || !cell.img) return;
      edit(function () { cell.img = null; cell.zoom = 1; cell.px = cell.py = 0.5; });
    }
    function cellSet(key, v) { var c = currentCell(); if (c) { c[key] = v; app.collagePreview(); draw(); } }
    function collageSet(key, v) { if (collage()) { collage()[key] = v; app.collagePreview(); draw(); } }

    /* ---------------- coordinates ----------------
       Picture pixels = pixels of the edit canvas (the whole composition). */
    function size() { return { w: app.editCanvas.width, h: app.editCanvas.height }; }
    function viewScale() { return (overlay.clientWidth || 1) / size().w; }
    function toPicture(e) {
      var r = overlay.getBoundingClientRect(), k = size().w / (r.width || 1);
      return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
    }
    function handles(l) {
      var s = size(), k = viewScale(), box = PC.elementBox(l, s.w, s.h);
      var a = l.rot * Math.PI / 180, c = Math.cos(a), n = Math.sin(a);
      function at(u, v) { return [(box.cx + u * c - v * n) * k, (box.cy + u * n + v * c) * k]; }
      var hw = box.w / 2, hh = box.h / 2, arm = 30 / k;
      var corners = [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)];
      var top = at(0, -hh), knob = at(0, -hh - arm);
      // keep the rotate knob reachable when the item sits at the top edge
      if (knob[1] < 10 || knob[1] > overlay.clientHeight - 10 || knob[0] < 10 || knob[0] > overlay.clientWidth - 10) {
        top = at(0, hh); knob = at(0, hh + arm);
      }
      return { box: box, corners: corners, top: top, knob: knob, centre: [box.cx * k, box.cy * k] };
    }
    function cellAt(p) {
      var c = collage();
      if (!c) return -1;
      var src = app.toSource(p[0], p[1]);
      if (!src) return -1;
      var d = app.sourceSize(), rects = PC.cellRects(c, d.w, d.h);
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        if (src[0] >= r.x && src[0] <= r.x + r.w && src[1] >= r.y && src[1] <= r.y + r.h) return i;
      }
      return -1;
    }

    /* ---------------- pointer ---------------- */
    var downPointers = {};
    overlay.addEventListener('pointerdown', function (e) {
      if (!active || e.button > 0) return;
      downPointers[e.pointerId] = true;
      if (Object.keys(downPointers).length > 1) { cancelDrag(); return; }   // two fingers zoom
      flush();
      if (document.activeElement && document.activeElement.blur && document.activeElement !== document.body) document.activeElement.blur();
      var p = toPicture(e), k = viewScale(), s = size();
      var vx = p[0] * k, vy = p[1] * k, grab = e.pointerType === 'mouse' ? 12 : 24;
      var l = selected(), mode = null;
      if (l && l.type !== 'frame' && l.visible && !l.locked) {
        var h = handles(l);
        if (Math.hypot(vx - h.knob[0], vy - h.knob[1]) <= grab) mode = 'rotate';
        else if (h.corners.some(function (c) { return Math.hypot(vx - c[0], vy - c[1]) <= grab; }) &&
                 Math.hypot(vx - h.centre[0], vy - h.centre[1]) > grab * 0.7) mode = 'scale';
        if (!mode) {
          var q = PC.toLocal(h.box, l.rot, p[0], p[1]);
          if (Math.abs(q[0]) <= h.box.w / 2 && Math.abs(q[1]) <= h.box.h / 2 && PC.hitTest(layers(), p[0], p[1], s.w, s.h) === l) mode = 'move';
        }
      }
      if (!mode) {
        var hit = PC.hitTest(layers(), p[0], p[1], s.w, s.h, 4 / k);
        if (hit) { select(hit.id); l = hit; mode = 'move'; }
      }
      if (mode) {
        drag = { kind: mode, id: e.pointerId, layer: l, from: p, before: app.snapshot(), moved: false,
          x: l.x, y: l.y, size: l.size, rot: l.rot };
      } else {
        if (selId) select(null);
        var i = cellAt(p);
        if (i >= 0) {
          cellIndex = i; sync(); draw();
          var src = app.toSource(p[0], p[1]);
          drag = { kind: 'cell', id: e.pointerId, index: i, from: p, src: src, before: app.snapshot(), moved: false,
            px: collage().cells[i].px, py: collage().cells[i].py };
        }
      }
      if (drag) { try { overlay.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ } }
    });

    overlay.addEventListener('pointermove', function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var p = toPicture(e), s = size(), k = viewScale();
      if (!drag.moved && Math.hypot(p[0] - drag.from[0], p[1] - drag.from[1]) * k < 4) return;
      drag.moved = true;
      if (drag.kind === 'cell') { dragCell(p); return; }
      var l = drag.layer;
      var cx = drag.x * s.w, cy = drag.y * s.h;
      guides = [];
      if (drag.kind === 'move') {
        var x = drag.x + (p[0] - drag.from[0]) / s.w, y = drag.y + (p[1] - drag.from[1]) / s.h;
        if (Math.abs(x - 0.5) * s.w * k < 7) { x = 0.5; guides.push('x'); }
        if (Math.abs(y - 0.5) * s.h * k < 7) { y = 0.5; guides.push('y'); }
        l.x = Math.max(0, Math.min(1, x)); l.y = Math.max(0, Math.min(1, y));
      } else if (drag.kind === 'scale') {
        var d0 = Math.hypot(drag.from[0] - cx, drag.from[1] - cy) || 1;
        l.size = Math.max(0.02, Math.min(2, drag.size * Math.hypot(p[0] - cx, p[1] - cy) / d0));
      } else {
        var turn = (Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(drag.from[1] - cy, drag.from[0] - cx)) * 180 / Math.PI;
        var deg = ((drag.rot + turn) % 360 + 540) % 360 - 180;
        var snap = Math.round(deg / 45) * 45;
        if (Math.abs(deg - snap) < 4) deg = snap;
        l.rot = Math.round(deg);
      }
      live();               // sliders and lists catch up on release
    });

    function dragCell(p) {
      var c = collage(), cell = c.cells[drag.index], img = cell.img && getImage(cell.img);
      if (!img) return;
      var d = app.sourceSize(), rect = PC.cellRects(c, d.w, d.h)[drag.index];
      var src = app.toSource(p[0], p[1]);
      var s = PC.cellSource(cell, img.width, img.height, rect);
      // the photo follows the finger
      var freeX = img.width - s.sw, freeY = img.height - s.sh;
      if (freeX > 0.5) cell.px = Math.max(0, Math.min(1, drag.px - (src[0] - drag.src[0]) / s.k / freeX));
      if (freeY > 0.5) cell.py = Math.max(0, Math.min(1, drag.py - (src[1] - drag.src[1]) / s.k / freeY));
      app.collagePreview();
      draw();
    }

    function release(e) {
      delete downPointers[e.pointerId];
      if (!drag || drag.id !== e.pointerId) return;
      var d = drag;
      drag = null; guides = [];
      if (e.type === 'pointercancel') { restore(d); return; }
      if (d.moved) { app.commitIfChanged(d.before); changed(); }
      else if (d.kind === 'cell' && !collage().cells[d.index].img) pick(d.index);
      draw();
    }
    function restore(d) {
      if (d.moved) app.restore(d.before);
      draw();
    }
    function cancelDrag() {
      if (!drag) return false;
      var d = drag;
      drag = null; guides = [];
      restore(d);
      return true;
    }
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    overlay.addEventListener('dblclick', function () {
      if (selectedText()) { setTab('text'); $('csText').focus(); $('csText').select(); }
    });

    /* ---------------- overlay drawing ---------------- */
    function draw() {
      var c = app.editCanvas;
      var on = active && !!state.image && !state.cropMode && !state.holdOriginal && state.compareMode === 'off';
      overlay.hidden = !on;
      if (!on) return;
      var w = c.clientWidth || c.width, h = c.clientHeight || c.height;
      overlay.style.left = c.offsetLeft + 'px'; overlay.style.top = c.offsetTop + 'px';
      overlay.style.width = w + 'px'; overlay.style.height = h + 'px';
      var dpr = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(w, h));
      var bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, bw, bh);
      // see retouch-ui.js: a clear with no drawing after it is not always shown
      ctx.fillStyle = 'rgba(0,0,0,0.004)';
      ctx.fillRect(0, 0, 1, 1);
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      drawCells();
      guides.forEach(function (g) {
        ctx.beginPath();
        if (g === 'x') { ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); }
        else { ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); }
        ctx.strokeStyle = '#f2b264'; ctx.lineWidth = 1; ctx.stroke();
      });
      var l = selected();
      if (!l || l.type === 'frame' || !l.visible) return;
      var H = handles(l);
      ctx.beginPath();
      H.corners.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.closePath();
      ctx.setLineDash(l.locked ? [5, 4] : []);
      stroke('#5b9dff');
      ctx.setLineDash([]);
      if (l.locked) return;                    // locked: outline only, no handles
      ctx.beginPath(); ctx.moveTo(H.top[0], H.top[1]); ctx.lineTo(H.knob[0], H.knob[1]); stroke('#5b9dff');
      H.corners.forEach(function (p) { dot(p, 6, '#fff'); });
      dot(H.knob, 8, '#f2b264');
    }
    function stroke(color) {
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.stroke();
      ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
    }
    function dot(p, r, fill) {
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#1d2433'; ctx.stroke();
    }
    function drawCells() {
      var c = collage();
      if (!c) return;
      var d = app.sourceSize(), k = viewScale();
      PC.cellRects(c, d.w, d.h).forEach(function (r, i) {
        var pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(function (p) { return app.fromSource(p[0], p[1]); });
        if (!pts[0]) return;
        var mx = (pts[0][0] + pts[2][0]) / 2 * k, my = (pts[0][1] + pts[2][1]) / 2 * k;
        if (!c.cells[i].img) {
          ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(23,24,28,.75)'; ctx.fill();
          ctx.beginPath(); ctx.moveTo(mx - 7, my); ctx.lineTo(mx + 7, my); ctx.moveTo(mx, my - 7); ctx.lineTo(mx, my + 7);
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        }
        if (i === cellIndex && !selId) {
          ctx.beginPath();
          pts.forEach(function (p, j) { if (j) ctx.lineTo(p[0] * k, p[1] * k); else ctx.moveTo(p[0] * k, p[1] * k); });
          ctx.closePath();
          stroke('#5b9dff');
        }
      });
    }

    /* ---------------- panel ---------------- */
    function el(tag, cls, html) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (html !== undefined) n.innerHTML = html;
      return n;
    }
    function button(host, label, cls, onClick) {
      var b = el('button', cls);
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', onClick);
      $(host).appendChild(b);
      return b;
    }
    function slider(host, label, min, max, def, get, set) {
      $(host).appendChild(app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: function (v) { set(v); draw(); } }));
    }
    /* sliders for a property of the selected element, shown in scaled units */
    function prop(host, label, key, min, max, def, scale) {
      scale = scale || 1;
      slider(host, label, min, max, def,
        function () { var l = selected(); return l && l[key] !== undefined ? Math.round(l[key] * scale) : def; },
        function (v) { var l = selected(); if (l && !l.locked) l[key] = v / scale; });
    }
    function frameSlider(label, key, min, max, step) {
      var row = app.makeSliderRow({ label: label, min: min, max: max, step: step || 0.5, def: 0,
        get: function () { var f = frameLayer(); return f ? f.frame[key] : 0; },
        set: function (v) { frameSet(key, v); } });
      // the reset button returns to the style's own value
      row.querySelector('.adj-reset').addEventListener('click', function () {
        var f = frameLayer();
        if (f) { frameSet(key, PC.frameDefaults(f.frame.style)[key]); changed(); }
      });
      $('csFrameSliders').appendChild(row);
    }
    /* colour inputs preview while picking and commit once */
    function colour(id, set) {
      var input = $(id);
      input.addEventListener('input', function () { begin(); set(input.value); live(); });
      input.addEventListener('change', function () { begin(); set(input.value); flush(); changed(); });
    }

    function setTab(name) {
      flush();
      tab = name;
      sync(); draw();
    }

    // tabs
    document.querySelectorAll('.cs-tab').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.cs); });
    });

    // text
    $('csAddText').addEventListener('click', function () { addText('basic'); });
    PC.TEXT_PRESETS.forEach(function (p) {
      var b = button('csStyles', p.name, 'cs-style cs-style-' + p.id, function () {
        var l = selectedText();
        if (!l) { addText(p.id); return; }
        if (l.locked) { app.toast('Unlock the layer to restyle it.'); return; }
        edit(function () { for (var k in p.style) l[k] = p.style[k]; });
      });
      b.dataset.preset = p.id;
    });
    var ta = $('csText');
    ta.addEventListener('focus', function () { begin(); });
    ta.addEventListener('input', function () {
      var l = selectedText();
      if (!l || l.locked) return;
      begin();
      l.text = ta.value;
      live();
      renderList();
    });
    ta.addEventListener('change', flush);
    ta.addEventListener('blur', flush);
    PC.FONTS.forEach(function (f) {
      var o = el('option');
      o.value = f.id; o.textContent = f.name; o.style.fontFamily = f.stack;
      $('csFont').appendChild(o);
    });
    $('csFont').addEventListener('change', function () { setProp('font', this.value); });
    document.querySelectorAll('[data-cs-toggle]').forEach(function (b) {
      b.addEventListener('click', function () { var l = selectedText(); if (l) setProp(b.dataset.csToggle, !l[b.dataset.csToggle]); });
    });
    document.querySelectorAll('[data-cs-align]').forEach(function (b) {
      b.addEventListener('click', function () { setProp('align', b.dataset.csAlign); });
    });
    ['bg', 'hollow', 'shadow'].forEach(function (key) {
      $('csOn-' + key).addEventListener('change', function () { setProp(key, this.checked); });
    });
    ['color', 'bgColor', 'strokeColor', 'shadowColor'].forEach(function (key) {
      colour('csColor-' + key, function (v) { var l = selectedText(); if (l && !l.locked) l[key] = v; });
    });
    prop('csTextSliders', 'Size', 'size', 2, 60, 9, 100);
    prop('csTextSliders', 'Rotate', 'rot', -180, 180, 0);
    prop('csTextSliders', 'Opacity', 'opacity', 0, 100, 100);
    prop('csSpacingSliders', 'Line spacing', 'lineHeight', 70, 250, 120, 100);
    prop('csSpacingSliders', 'Letter spacing', 'letterSpacing', -5, 60, 0, 100);
    prop('csBgSliders', 'Back opacity', 'bgOpacity', 0, 100, 60);
    prop('csOutlineSliders', 'Outline width', 'stroke', 0, 20, 0, 100);
    prop('csShadowSliders', 'Shadow blur', 'shadowBlur', 0, 100, 15, 100);
    prop('csShadowSliders', 'Shadow X', 'shadowX', -30, 30, 4, 100);
    prop('csShadowSliders', 'Shadow Y', 'shadowY', -30, 30, 6, 100);

    // stickers
    PC.CATEGORIES.forEach(function (c) {
      var b = button('csCats', c[1], 'cat-chip', function () { category = c[0]; sync(); });
      b.dataset.cat = c[0];
    });
    PC.STICKERS.forEach(function (s) {
      var b = el('button', 'cs-sticker', PC.stickerSVG(s.id));
      b.type = 'button';
      b.title = s.name;
      b.setAttribute('aria-label', 'Add sticker: ' + s.name);
      b.dataset.sticker = s.id;
      b.addEventListener('click', function () { addSticker(s.id); });
      $('csStickerGrid').appendChild(b);
    });
    colour('csStickerColor', function (v) { var l = selectedSticker(); if (l && !l.locked) l.color = v; });
    prop('csStickerSliders', 'Size', 'size', 2, 150, 22, 100);
    prop('csStickerSliders', 'Rotate', 'rot', -180, 180, 0);
    prop('csStickerSliders', 'Opacity', 'opacity', 0, 100, 100);
    prop('csStickerSliders', 'Stretch', 'stretch', 40, 300, 100, 100);

    // frames
    button('csFrameStyles', 'None', 'cs-frame-btn', function () { setFrameStyle(null); }).dataset.frame = '';
    PC.FRAME_STYLES.forEach(function (s) {
      button('csFrameStyles', s.name, 'cs-frame-btn', function () { setFrameStyle(s.id); }).dataset.frame = s.id;
    });
    frameSlider('Thickness', 'thickness', 0, 20);
    frameSlider('Inner spacing', 'spacing', 0, 15);
    frameSlider('Corner radius', 'radius', 0, 50);
    frameSlider('Opacity', 'opacity', 0, 100, 1);
    colour('csFrameColor', function (v) { frameSet('color', v); });
    colour('csFrameBg', function (v) { frameSet('bg', v); });
    $('csKeepSize').addEventListener('change', function () {
      var f = frameLayer(), on = this.checked;
      if (f && !f.locked) edit(function () { f.frame.keepSize = on; });
    });

    // collage
    PC.LAYOUTS.forEach(function (lay) {
      var icon = '<svg viewBox="0 0 40 40" aria-hidden="true">' + lay.cells.map(function (c) {
        return '<rect x="' + (c[0] * 36 + 3) + '" y="' + (c[1] * 36 + 3) + '" width="' + (c[2] * 36 - 2) + '" height="' + (c[3] * 36 - 2) + '" rx="1.5"/>';
      }).join('') + '</svg>';
      var b = el('button', 'cs-layout', icon);
      b.type = 'button';
      b.title = lay.cells.length + ' photos · ' + lay.name;
      b.setAttribute('aria-label', b.title);
      b.dataset.layout = lay.id;
      b.addEventListener('click', function () { startCollage(lay.id); });
      $('csLayouts').appendChild(b);
    });
    PC.ASPECTS.forEach(function (a) {
      var o = el('option'); o.value = a[0]; o.textContent = a[0]; $('csAspect').appendChild(o);
    });
    $('csAspect').addEventListener('change', function () { var v = this.value; if (collage()) edit(function () { collage().aspect = v; }); });
    $('csSize').addEventListener('change', function () { var v = +this.value; if (collage()) edit(function () { collage().size = v; }); });
    slider('csCollageSliders', 'Spacing', 0, 12, 2, function () { return collage() ? collage().gap : 2; }, function (v) { collageSet('gap', v); });
    slider('csCollageSliders', 'Cell corners', 0, 30, 0, function () { return collage() ? collage().radius : 0; }, function (v) { collageSet('radius', v); });
    colour('csCollageBg', function (v) { if (collage()) collage().bg = v; });
    colour('csCellBg', function (v) { if (collage()) { collage().cellBg = v; } });
    colour('csThisCellBg', function (v) { var c = currentCell(); if (c) c.bg = v; });
    slider('csCellSliders', 'Zoom', 100, 500, 100,
      function () { var c = currentCell(); return c ? Math.round(c.zoom * 100) : 100; },
      function (v) { cellSet('zoom', v / 100); });
    slider('csCellSliders', 'Pan X', 0, 100, 50,
      function () { var c = currentCell(); return c ? Math.round(c.px * 100) : 50; },
      function (v) { cellSet('px', v / 100); });
    slider('csCellSliders', 'Pan Y', 0, 100, 50,
      function () { var c = currentCell(); return c ? Math.round(c.py * 100) : 50; },
      function (v) { cellSet('py', v / 100); });
    $('csAddPhotos').addEventListener('click', function () { pick(-1); });
    $('csReplace').addEventListener('click', function () { pick(cellIndex); });
    $('csRemovePhoto').addEventListener('click', removePhoto);
    $('csCloseCollage').addEventListener('click', closeCollage);
    $('csFile').addEventListener('change', function () {
      var files = Array.prototype.slice.call(this.files || []);
      this.value = '';
      addFiles(files, pickTarget);
    });

    // selection bar and layer order
    $('csDup').addEventListener('click', duplicate);
    $('csDel').addEventListener('click', function () { if (selId) remove(selId); });
    $('csDeselect').addEventListener('click', function () { select(null); });
    document.querySelectorAll('[data-cs-move]').forEach(function (b) {
      b.addEventListener('click', function () { move(b.dataset.csMove); });
    });

    /* ---------------- layer list ---------------- */
    var ICONS = {
      eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/></svg>',
      eyeOff: '<svg viewBox="0 0 24 24"><path d="M4 4l16 16M9.500 6.300C10.300 6.100 11.100 6 12 6c6.500 0 10 6 10 6a17 17 0 0 1-3 3.600M6 8C3.500 9.800 2 12 2 12s3.500 6 10 6c1.400 0 2.700-.300 3.800-.700"/></svg>',
      lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
      unlock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.500-2"/></svg>',
      pen: '<svg viewBox="0 0 24 24"><path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/></svg>'
    };
    function renderList() {
      var host = $('csLayerList');
      var sig = JSON.stringify([selId, renaming, layers().map(function (l) {
        return [l.id, l.name, l.visible, l.locked, l.type === 'text' ? l.text.slice(0, 30) : l.color];
      })]);
      if (sig === listSig) return;
      listSig = sig;
      host.textContent = '';
      layers().slice().reverse().forEach(function (l) {
        var row = el('div', 'cs-layer' + (l.id === selId ? ' active' : '') + (l.visible ? '' : ' off'));
        row.dataset.id = l.id;
        var icon = el('span', 'cs-layer-icon', l.type === 'sticker' ? PC.stickerSVG(l.sticker) : l.type === 'frame' ? '▣' : 'T');
        row.appendChild(icon);
        if (renaming === l.id) {
          var input = el('input', 'cs-rename');
          input.type = 'text'; input.value = l.name; input.maxLength = 40;
          input.setAttribute('aria-label', 'Layer name');
          var done = function (keep) {
            if (renaming !== l.id) return;
            renaming = null;
            var v = input.value.trim();
            if (keep && v && v !== l.name) edit(function () { l.name = v; });
            else sync();
          };
          input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') done(true);
            if (e.key === 'Escape') { e.stopPropagation(); done(false); }
          });
          input.addEventListener('blur', function () { done(true); });
          row.appendChild(input);
          setTimeout(function () { input.focus(); input.select(); }, 0);
        } else {
          var name = el('button', 'cs-layer-name');
          name.type = 'button';
          name.textContent = l.name;
          if (l.type === 'text') { var sub = el('small'); sub.textContent = l.text.replace(/\n/g, ' ').slice(0, 30); name.appendChild(sub); }
          name.addEventListener('click', function () { select(l.id); });
          name.addEventListener('dblclick', function () { renaming = l.id; selId = l.id; sync(); });
          row.appendChild(name);
        }
        [['rename', ICONS.pen, 'Rename'],
          ['visible', l.visible ? ICONS.eye : ICONS.eyeOff, l.visible ? 'Hide' : 'Show'],
          ['locked', l.locked ? ICONS.lock : ICONS.unlock, l.locked ? 'Unlock' : 'Lock']].forEach(function (a) {
          var b = el('button', 'cs-layer-btn' + (a[0] === 'locked' && l.locked ? ' on' : ''), a[1]);
          b.type = 'button';
          b.dataset.act = a[0];
          b.title = a[2]; b.setAttribute('aria-label', a[2] + ' ' + l.name);
          b.addEventListener('click', function () {
            if (a[0] === 'rename') { renaming = l.id; selId = l.id; sync(); draw(); }
            else toggle(l.id, a[0]);
          });
          row.appendChild(b);
        });
        host.appendChild(row);
      });
      var base = el('div', 'cs-layer base');
      base.appendChild(el('span', 'cs-layer-icon', '▦'));
      var label = el('span', 'cs-layer-name');
      label.textContent = collage() ? 'Collage' : 'Photo';
      base.appendChild(label);
      base.appendChild(el('span', 'cs-layer-fixed', 'base'));
      host.appendChild(base);
    }

    /* ---------------- sync panel with state ---------------- */
    function show(id, on) { $(id).hidden = !on; }
    function setValue(id, v) { var n = $(id); if (document.activeElement !== n && n.value !== String(v)) n.value = v; }
    function sync() {
      if (selId && !find(selId)) selId = null;
      var l = selected(), t = selectedText(), s = selectedSticker(), f = frameLayer(), c = collage();
      if (c && cellIndex >= cellCount()) cellIndex = cellCount() - 1;
      document.querySelectorAll('.cs-tab').forEach(function (b) {
        var on = b.dataset.cs === tab;
        b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on));
      });
      ['text', 'stickers', 'frames', 'collage', 'layers'].forEach(function (n) { show('cs-' + n, tab === n); });

      var bar = !!l && tab !== 'collage';
      show('csSelBar', bar);
      if (bar) {
        $('csSelName').textContent = l.name + (l.locked ? ' · locked' : '');
        $('csDup').disabled = l.type === 'frame';
        $('csDel').disabled = l.locked;
        var i = layers().indexOf(l);
        document.querySelectorAll('[data-cs-move]').forEach(function (b) {
          var up = b.dataset.csMove === 'up' || b.dataset.csMove === 'front';
          b.disabled = up ? i === layers().length - 1 : i === 0;
        });
      }

      show('csTextEdit', !!t);
      if (t) {
        setValue('csText', t.text);
        setValue('csFont', t.font);
        document.querySelectorAll('[data-cs-toggle]').forEach(function (b) {
          b.classList.toggle('active', !!t[b.dataset.csToggle]); b.setAttribute('aria-pressed', String(!!t[b.dataset.csToggle]));
        });
        document.querySelectorAll('[data-cs-align]').forEach(function (b) {
          b.classList.toggle('active', t.align === b.dataset.csAlign); b.setAttribute('aria-pressed', String(t.align === b.dataset.csAlign));
        });
        $('csOn-bg').checked = t.bg; $('csOn-hollow').checked = t.hollow; $('csOn-shadow').checked = t.shadow;
        ['color', 'bgColor', 'strokeColor', 'shadowColor'].forEach(function (k) { setValue('csColor-' + k, t[k]); });
        $('csTextEdit').querySelectorAll('input,textarea,select,button').forEach(function (n) { n.disabled = t.locked; });
      }

      document.querySelectorAll('#csCats .cat-chip').forEach(function (b) { b.classList.toggle('active', b.dataset.cat === category); });
      document.querySelectorAll('.cs-sticker').forEach(function (b) { b.hidden = PC.STICKER_BY_ID[b.dataset.sticker].cat !== category; });
      show('csStickerEdit', !!s);
      if (s) {
        show('csStickerColorRow', PC.stickerColorable(s.sticker));
        setValue('csStickerColor', s.color);
        $('csStickerEdit').querySelectorAll('input,button').forEach(function (n) { n.disabled = s.locked; });
      }

      document.querySelectorAll('.cs-frame-btn').forEach(function (b) {
        b.classList.toggle('active', f && f.visible ? b.dataset.frame === f.frame.style : b.dataset.frame === '');
      });
      show('csFrameEdit', !!f);
      if (f) {
        setValue('csFrameColor', f.frame.color); setValue('csFrameBg', f.frame.bg);
        $('csKeepSize').checked = !!f.frame.keepSize || !!state.resize;
        $('csFrameEdit').querySelectorAll('input,button').forEach(function (n) { n.disabled = f.locked; });
        if (state.resize) $('csKeepSize').disabled = true;      // exact resize size wins
        show('csResizeNote', !!state.resize);
      }

      show('csCollageStart', !c);
      show('csCollageEdit', !!c);
      show('csUseRow', !c && !!state.image);
      document.querySelectorAll('.cs-layout').forEach(function (b) { b.classList.toggle('active', !!c && b.dataset.layout === c.layout); });
      if (c) {
        setValue('csAspect', c.aspect); setValue('csSize', c.size);
        setValue('csCollageBg', c.bg); setValue('csCellBg', c.cellBg);
        var cell = c.cells[cellIndex];
        $('csCellTitle').textContent = 'Cell ' + (cellIndex + 1) + ' of ' + cellCount() + (cell.img ? '' : ' · empty');
        setValue('csThisCellBg', cell.bg || c.cellBg);
        $('csRemovePhoto').disabled = !cell.img;
        $('csReplace').textContent = cell.img ? 'Replace photo' : 'Choose photo';
        show('csCellAdjust', !!cell.img);
        show('csCloseCollage', !!c.ret);
      }
      renderList();
    }

    /* ---------------- outside API ---------------- */
    function setActive(on) {
      if (!on) { flush(); cancelDrag(); }
      active = on;
      if (on) { app.prepare(); sync(); }
      draw();
    }
    function reset() {
      pending = null; drag = null; selId = null; cellIndex = 0; assets = {}; Object.keys(spriteCache).forEach(function (k) { delete spriteCache[k]; }); listSig = ''; renaming = null;
      sync(); draw();
    }
    /* keyboard: returns true when the key was used */
    function key(e) {
      if (!active) return false;
      var l = selected();
      if (e.key === 'Escape') {
        if (cancelDrag()) return true;
        if (selId) { select(null); return true; }
        return false;
      }
      if (!l || l.type === 'frame') return false;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(l.id); return true; }
      var step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step && !l.locked) {
        e.preventDefault();
        var s = size(), px = e.shiftKey ? 10 : 1;
        edit(function () {
          l.x = Math.max(0, Math.min(1, l.x + step[0] * px / s.w));
          l.y = Math.max(0, Math.min(1, l.y + step[1] * px / s.h));
        });
        return true;
      }
      return false;
    }

    sync();
    return {
      setActive: setActive, active: function () { return active; }, draw: draw, sync: sync, reset: reset,
      flush: flush, key: key, cancelDrag: cancelDrag, dragging: function () { return !!drag; },
      getImage: getImage, addFiles: function (files) { return addFiles(files, -1); }, cache: spriteCache,
      select: select, selectedId: function () { return selId; }
    };
  }

  global.PrismCreativeUI = { init: init };
})(window);
