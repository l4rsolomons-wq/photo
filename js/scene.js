/* Prism Photo Editor — the portrait "scene" (v2.0): one subject selection used
   by both Background Studio and Silhouette Creator. DOM-free.

   Preview, Accurate Preview and export all finish a render through render(). */
(function (global) {
  'use strict';

  function edgeDefaults() { return { refine: 50, shift: 0, feather: 4, soft: 60, fill: true }; }
  function empty() {
    return { strokes: [], edge: edgeDefaults(), bg: global.PhotoBackground.defaults(), sil: global.PhotoSilhouette.defaults() };
  }
  function shallow(o) { var out = {}; for (var k in o) out[k] = o[k]; return out; }
  /* strokes never change once painted, so snapshots share them */
  function copy(s) {
    if (!s) return empty();
    return { strokes: s.strokes.slice(), edge: shallow(s.edge), bg: shallow(s.bg), sil: shallow(s.sil) };
  }
  function selected(s) { return !!s && global.PhotoMatte.hasSeeds(s.strokes); }
  /* is anything on screen different because of the scene? */
  function isActive(s) {
    return selected(s) && (global.PhotoBackground.active(s.bg) || global.PhotoSilhouette.active(s.sil));
  }
  function maskKey(s) {
    return s.strokes.map(function (t) { return t.id; }).join() + '|' + !!s.edge.fill;
  }

  /* img: the edited picture; T: original <-> img pixels; guide: the picture's
     RGBA before any look; scene: plain data; mask: from PhotoMatte.segment;
     backdrop: {data,width,height} or null. A ready alpha may be passed in. */
  function render(img, T, guide, scene, mask, backdrop, alpha) {
    if (!scene || !mask || !isActive(scene)) return img;
    alpha = alpha || global.PhotoMatte.alphaFor(img.width, img.height, T, guide, mask, scene.edge);
    var out = img;
    if (global.PhotoBackground.active(scene.bg)) out = global.PhotoBackground.apply(out, alpha, scene.bg, backdrop);
    if (global.PhotoSilhouette.active(scene.sil)) out = global.PhotoSilhouette.apply(out, alpha, scene.sil);
    return out;
  }

  global.PhotoScene = { empty: empty, copy: copy, edgeDefaults: edgeDefaults, selected: selected, isActive: isActive, maskKey: maskKey, render: render };
})(typeof window !== 'undefined' ? window : globalThis);
