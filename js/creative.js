/* Prism Photo Editor — Creative Studio engine (v1.5): text, stickers, frames,
   layers and collage. Local canvas drawing only: no network, no fonts to
   download, no image assets.

   Text and stickers are placed relative to the finished picture:
   x, y  = centre as a fraction of its width / height
   size  = fraction of its shorter side
   so the preview and a full-resolution export are the same composition. */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* ---------------- typography ---------------- */
  /* Stacks of fonts that ship with operating systems; nothing is downloaded. */
  var FONTS = [
    { id: 'sans', name: 'Sans', stack: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
    { id: 'serif', name: 'Serif', stack: 'Georgia, "Times New Roman", "Noto Serif", "DejaVu Serif", serif' },
    { id: 'classic', name: 'Classic', stack: '"Palatino Linotype", Palatino, "Book Antiqua", Garamond, "URW Palladio L", serif' },
    { id: 'rounded', name: 'Rounded', stack: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Varela Round", "Trebuchet MS", sans-serif' },
    { id: 'condensed', name: 'Condensed', stack: '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", sans-serif-condensed, "DejaVu Sans Condensed", sans-serif' },
    { id: 'heavy', name: 'Heavy', stack: 'Impact, Haettenschweiler, "Arial Black", sans-serif-black, "DejaVu Sans", sans-serif' },
    { id: 'script', name: 'Script', stack: '"Segoe Script", "Snell Roundhand", "Brush Script MT", "Dancing Script", cursive' },
    { id: 'mono', name: 'Mono', stack: 'ui-monospace, Menlo, Consolas, "Courier New", "DejaVu Sans Mono", monospace' }
  ];
  function fontStack(id) {
    for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i].stack;
    return FONTS[0].stack;
  }

  var TEXT_DEFAULTS = {
    text: 'Your text', font: 'sans', size: 0.09, bold: false, italic: false,
    underline: false, strike: false, align: 'center', lineHeight: 1.2, letterSpacing: 0,
    color: '#ffffff', hollow: false, bg: false, bgColor: '#000000', bgOpacity: 60,
    stroke: 0, strokeColor: '#000000',
    shadow: false, shadowColor: '#000000', shadowBlur: 0.15, shadowX: 0.04, shadowY: 0.06
  };
  /* Every preset sets every styling property, so switching leaves no leftovers. */
  var STYLE_BASE = {
    font: 'sans', bold: false, italic: false, underline: false, strike: false,
    lineHeight: 1.2, letterSpacing: 0, color: '#ffffff', hollow: false,
    bg: false, bgColor: '#000000', bgOpacity: 60, stroke: 0, strokeColor: '#000000',
    shadow: false, shadowColor: '#000000', shadowBlur: 0.15, shadowX: 0.04, shadowY: 0.06
  };
  function preset(id, name, extra) {
    var style = {};
    for (var k in STYLE_BASE) style[k] = STYLE_BASE[k];
    for (k in extra) style[k] = extra[k];
    return { id: id, name: name, style: style };
  }
  var TEXT_PRESETS = [
    preset('basic', 'Basic', {}),
    preset('title', 'Bold title', { font: 'heavy', bold: true, letterSpacing: 0.02, lineHeight: 1.05, stroke: 0.06, shadow: true, shadowBlur: 0.1 }),
    preset('elegant', 'Elegant', { font: 'classic', italic: true, letterSpacing: 0.04, color: '#fbf3e4', shadow: true, shadowBlur: 0.25, shadowX: 0, shadowY: 0.03 }),
    preset('modern', 'Modern', { font: 'condensed', bold: true, letterSpacing: 0.18, color: '#111216', bg: true, bgColor: '#ffffff', bgOpacity: 92 }),
    preset('vintage', 'Vintage', { font: 'serif', bold: true, color: '#f3dfb0', stroke: 0.08, strokeColor: '#6b3a1f', shadow: true, shadowColor: '#2b160a', shadowBlur: 0, shadowX: 0.07, shadowY: 0.07 }),
    preset('neon', 'Neon', { font: 'rounded', bold: true, color: '#ffffff', stroke: 0.05, strokeColor: '#ff4fd8', shadow: true, shadowColor: '#ff2bd0', shadowBlur: 0.45, shadowX: 0, shadowY: 0 }),
    preset('shadowed', 'Shadowed', { bold: true, shadow: true, shadowBlur: 0.12, shadowX: 0.08, shadowY: 0.1 }),
    preset('outline', 'Outline', { font: 'heavy', hollow: true, stroke: 0.07, strokeColor: '#ffffff' })
  ];

  /* ---------------- stickers (vector, drawn from path data) ---------------- */
  /* Each part: d = SVG path in a 100×100 box; f = fill, s = stroke
     ('c' is the colour chosen by the user), w = stroke width. */
  function C(cx, cy, r) {
    return 'M' + (cx - r) + ' ' + cy + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0z';
  }
  function poly(n, r1, r2, rot) {
    var d = '', total = r2 === undefined ? n : n * 2;
    for (var i = 0; i < total; i++) {
      var a = (rot || 0) - Math.PI / 2 + i / total * Math.PI * 2;
      var r = (r2 !== undefined && i % 2) ? r2 : r1;
      d += (i ? 'L' : 'M') + (50 + Math.cos(a) * r).toFixed(1) + ' ' + (50 + Math.sin(a) * r).toFixed(1);
    }
    return d + 'z';
  }
  var HEART = 'M50 88C20 68 6 52 6 33C6 19 17 10 29 10C38 10 46 15 50 24C54 15 62 10 71 10C83 10 94 19 94 33C94 52 80 68 50 88z';
  function fillC(d) { return [{ d: d, f: 'c' }]; }
  function lineC(d, w) { return [{ d: d, s: 'c', w: w || 8 }]; }
  var FACE = [{ d: C(50, 50, 46), f: 'c' }, { d: C(50, 50, 46), s: '#8a5a00', w: 3 }];
  var INK = '#3b2a12';
  function face(parts) { return FACE.concat(parts); }
  var EYES = [{ d: C(34, 40, 6), f: INK }, { d: C(66, 40, 6), f: INK }];

  var CATEGORIES = [
    ['shapes', 'Shapes'], ['arrows', 'Arrows'], ['bubbles', 'Speech bubbles'], ['stars', 'Stars'],
    ['hearts', 'Hearts'], ['decor', 'Decorative'], ['emoji', 'Emoji'], ['photo', 'Photo decor']
  ];
  var STICKERS = [];
  function S(cat, id, name, color, parts) { STICKERS.push({ id: id, cat: cat, name: name, color: color, parts: parts }); }

  S('shapes', 'circle', 'Circle', '#ff5c6c', fillC(C(50, 50, 46)));
  S('shapes', 'ring', 'Ring', '#ffffff', lineC(C(50, 50, 42), 8));
  S('shapes', 'square', 'Square', '#5b9dff', fillC('M6 6H94V94H6z'));
  S('shapes', 'rounded', 'Rounded square', '#7ee0b8', fillC('M24 6H76Q94 6 94 24V76Q94 94 76 94H24Q6 94 6 76V24Q6 6 24 6z'));
  S('shapes', 'triangle', 'Triangle', '#f2b264', fillC('M50 6L96 90H4z'));
  S('shapes', 'hexagon', 'Hexagon', '#b48ce8', fillC(poly(6, 48)));
  S('shapes', 'diamond', 'Diamond', '#ffffff', fillC('M50 2L90 50L50 98L10 50z'));
  S('shapes', 'frame-box', 'Outline box', '#ffffff', lineC('M7 7H93V93H7z', 6));

  S('arrows', 'arrow', 'Arrow', '#ffffff', fillC('M4 39H58V18L97 50L58 82V61H4z'));
  S('arrows', 'arrow-thin', 'Thin arrow', '#ffffff', lineC('M6 50H92M68 26L93 50L68 74', 7));
  S('arrows', 'arrow-curve', 'Curved arrow', '#f2b264', lineC('M10 82C14 38 46 18 86 28M66 12L88 29L68 48', 8));
  S('arrows', 'arrow-double', 'Double arrow', '#ffffff', fillC('M3 50L28 25V41H72V25L97 50L72 75V59H28V75z'));
  S('arrows', 'arrow-hand', 'Hand-drawn', '#ff5c6c', lineC('M8 66C28 44 42 74 56 52C64 40 72 36 90 34M72 20L92 34L76 52', 6));
  S('arrows', 'chevrons', 'Chevrons', '#7ee0b8', lineC('M14 20L42 50L14 80M42 20L70 50L42 80M70 20L94 50L70 80', 8));

  S('bubbles', 'speech', 'Speech', '#ffffff', fillC('M16 10H84Q96 10 96 22V60Q96 72 84 72H46L24 92L28 72H16Q4 72 4 60V22Q4 10 16 10z'));
  S('bubbles', 'speech-round', 'Round speech', '#ffffff', fillC('M50 8C77 8 97 23 97 43C97 63 77 78 50 78C45 78 40 77 36 76L14 93L21 69C10 63 3 54 3 43C3 23 23 8 50 8z'));
  S('bubbles', 'thought', 'Thought', '#ffffff', fillC('M27 68C12 70 3 58 10 47C2 36 12 22 25 25C30 9 52 6 61 18C74 10 92 19 89 34C100 42 96 62 80 62C78 74 60 78 52 68C45 76 31 76 27 68z' + C(20, 82, 7) + C(8, 93, 4)));
  S('bubbles', 'shout', 'Shout', '#ffe25c', fillC(poly(14, 50, 34)));
  S('bubbles', 'speech-outline', 'Outline speech', '#ffffff', lineC('M16 10H84Q94 10 94 20V62Q94 72 84 72H46L24 91L28 72H16Q6 72 6 62V20Q6 10 16 10z', 5));
  S('bubbles', 'caption', 'Caption box', '#111216', fillC('M4 24H96V70H58L50 82L42 70H4z'));

  S('stars', 'star', 'Star', '#ffd34d', fillC(poly(5, 50, 21)));
  S('stars', 'star-outline', 'Outline star', '#ffd34d', lineC(poly(5, 45, 20), 6));
  S('stars', 'star4', 'Sparkle', '#ffffff', fillC('M50 2C54 34 66 46 98 50C66 54 54 66 50 98C46 66 34 54 2 50C34 46 46 34 50 2z'));
  S('stars', 'star6', 'Six point', '#7ee0b8', fillC(poly(6, 50, 26)));
  S('stars', 'burst', 'Burst', '#ff8a3d', fillC(poly(18, 50, 37)));
  S('stars', 'sparkles', 'Sparkles', '#ffe9a8', fillC('M36 10C39 32 47 40 68 43C47 46 39 54 36 76C33 54 25 46 4 43C25 40 33 32 36 10zM76 54C78 66 82 71 95 73C82 75 78 80 76 93C74 80 70 75 57 73C70 71 74 66 76 54zM78 6C79 14 82 17 90 18C82 19 79 22 78 30C77 22 74 19 66 18C74 17 77 14 78 6z'));

  S('hearts', 'heart', 'Heart', '#ff4d6d', fillC(HEART));
  S('hearts', 'heart-outline', 'Outline heart', '#ff4d6d', [{ d: HEART, s: 'c', w: 6 }]);
  S('hearts', 'heart-shine', 'Glossy heart', '#e8294f', [{ d: HEART, f: 'c' }, { d: 'M18 34C18 24 26 18 34 19', s: '#ffffff', w: 6 }]);
  S('hearts', 'hearts-two', 'Two hearts', '#ff7ab0', fillC('M34 82C16 70 6 58 6 45C6 35 14 29 22 29C28 29 32 32 34 38C36 32 41 29 47 29C55 29 62 35 62 45C62 58 52 70 34 82zM70 50C58 42 52 34 52 25C52 18 57 14 63 14C66 14 69 16 70 20C72 16 75 14 79 14C85 14 91 18 91 25C91 34 82 42 70 50z'));
  S('hearts', 'heart-arrow', 'Heart & arrow', '#ff4d6d', [{ d: HEART, f: 'c' }, { d: 'M2 78L96 16M80 15L97 15L92 32M2 66L14 78L5 90', s: '#ffffff', w: 5 }]);
  S('hearts', 'heart-doodle', 'Doodle heart', '#ffffff', lineC('M50 84C24 68 10 52 12 34C14 16 40 12 50 30C58 12 86 14 88 34C90 52 74 70 46 86', 5));

  S('decor', 'sun', 'Sun', '#ffc933', [{ d: C(50, 50, 22), f: 'c' }, { d: 'M50 4V18M50 82V96M4 50H18M82 50H96M17 17L27 27M73 73L83 83M17 83L27 73M73 27L83 17', s: 'c', w: 7 }]);
  S('decor', 'moon', 'Moon', '#ffe9a8', fillC('M62 6C34 10 18 32 20 56C23 80 46 96 70 92C79 90 87 85 92 79C66 84 46 68 44 46C42 28 50 14 62 6z'));
  S('decor', 'flower', 'Flower', '#ff8fc7', [{ d: C(50, 22, 18) + C(77, 41, 18) + C(66, 73, 18) + C(34, 73, 18) + C(23, 41, 18), f: 'c' }, { d: C(50, 50, 15), f: '#ffd34d' }]);
  S('decor', 'leaf', 'Leaf', '#5fbf6a', [{ d: 'M10 90C10 40 40 10 90 10C90 60 60 90 10 90z', f: 'c' }, { d: 'M10 90L70 30', s: '#ffffff', w: 4 }]);
  S('decor', 'cloud', 'Cloud', '#ffffff', fillC('M25 76C10 76 4 66 6 57C8 47 18 44 24 46C24 30 38 20 50 24C58 26 64 32 66 40C78 36 94 44 94 60C94 70 86 76 76 76z'));
  S('decor', 'crown', 'Crown', '#ffc933', fillC('M8 80L4 24L30 46L50 12L70 46L96 24L92 80zM10 86H90V94H10z'));
  S('decor', 'bolt', 'Lightning', '#ffe25c', fillC('M58 2L16 56H44L36 98L84 40H54z'));
  S('decor', 'confetti', 'Confetti', '#5b9dff', [{ d: 'M10 20L20 12L26 22L16 30zM72 8L84 14L78 26zM40 70L52 66L56 80L44 84z', f: 'c' }, { d: C(46, 24, 6) + C(86, 56, 7) + C(14, 64, 5), f: '#ff5c8a' }, { d: 'M58 40q8 -10 14 0t14 0M16 88q8 -10 14 0t14 0', s: '#ffd34d', w: 5 }]);

  S('emoji', 'smile', 'Smile', '#ffd33d', face(EYES.concat([{ d: 'M28 62Q50 84 72 62', s: INK, w: 6 }])));
  S('emoji', 'grin', 'Grin', '#ffd33d', face(EYES.concat([{ d: 'M24 58H76Q72 84 50 84Q28 84 24 58z', f: INK }, { d: 'M30 62H70L67 68H33z', f: '#ffffff' }])));
  S('emoji', 'wink', 'Wink', '#ffd33d', face([{ d: C(34, 40, 6), f: INK }, { d: 'M58 42Q66 34 74 42', s: INK, w: 6 }, { d: 'M28 62Q50 82 72 62', s: INK, w: 6 }]));
  S('emoji', 'love', 'Heart eyes', '#ffd33d', face([{ d: 'M34 50C24 43 21 39 21 34C21 28 30 26 34 32C38 26 47 28 47 34C47 39 44 43 34 50zM66 50C56 43 53 39 53 34C53 28 62 26 66 32C70 26 79 28 79 34C79 39 76 43 66 50z', f: '#e8294f' }, { d: 'M28 62Q50 86 72 62z', f: INK }]));
  S('emoji', 'cool', 'Cool', '#ffd33d', face([{ d: 'M14 32H86V38H82Q80 54 66 54Q54 54 53 38H47Q46 54 34 54Q20 54 18 38H14z', f: '#20222a' }, { d: 'M32 68Q52 80 70 64', s: INK, w: 6 }]));
  S('emoji', 'wow', 'Surprised', '#ffd33d', face(EYES.concat([{ d: C(50, 68, 11), f: INK }])));
  S('emoji', 'sad', 'Sad', '#ffd33d', face(EYES.concat([{ d: 'M30 74Q50 56 70 74', s: INK, w: 6 }])));
  S('emoji', 'laugh', 'Laughing', '#ffd33d', face([{ d: 'M24 44Q34 32 44 44M56 44Q66 32 76 44', s: INK, w: 6 }, { d: 'M22 56H78Q74 86 50 86Q26 86 22 56z', f: INK }, { d: 'M8 48Q18 58 12 66Q2 66 8 48zM92 48Q82 58 88 66Q98 66 92 48z', f: '#4db8ff' }]));

  S('photo', 'tape', 'Washi tape', '#e9d8a6', fillC('M2 36L9 33L5 41L11 47L4 53L9 60L3 65L94 68L90 60L98 55L91 48L97 42L92 37L98 32z'));
  S('photo', 'corner', 'Photo corner', '#c9a25a', [{ d: 'M2 2H78L60 20H20V60L2 78z', f: 'c' }]);
  S('photo', 'pin', 'Push pin', '#e8294f', [{ d: 'M48 58L52 58L51 96L49 96z', f: '#8b909c' }, { d: 'M32 8H68V16L62 20V40Q76 46 76 58H24Q24 46 38 40V20L32 16z', f: 'c' }]);
  S('photo', 'banner', 'Ribbon banner', '#c0392b', [{ d: 'M2 38H22V76H2L11 57zM98 38H78V76H98L89 57z', f: 'c' }, { d: 'M14 26H86V64H14z', f: 'c' }, { d: 'M19 31H81M19 59H81', s: '#ffffff', w: 2 }]);
  S('photo', 'camera', 'Camera', '#ffffff', [{ d: 'M8 28H28L36 16H64L72 28H92Q96 28 96 34V80Q96 84 92 84H8Q4 84 4 80V34Q4 28 8 28z', f: 'c' }, { d: C(50, 55, 20), f: '#20222a' }, { d: C(50, 55, 11), f: '#5b9dff' }]);
  S('photo', 'pin-map', 'Location pin', '#ff5c6c', [{ d: 'M50 4C31 4 17 18 17 36C17 58 50 96 50 96C50 96 83 58 83 36C83 18 69 4 50 4z', f: 'c' }, { d: C(50, 36, 13), f: '#ffffff' }]);
  S('photo', 'underline', 'Brush underline', '#ffd34d', lineC('M4 60C24 46 62 42 96 46M14 68C40 58 66 56 86 60', 7));
  S('photo', 'circle-mark', 'Circled', '#ff5c6c', lineC('M54 8C24 6 6 26 7 52C9 80 36 94 62 90C86 86 96 66 92 42C88 18 62 8 38 14', 4));

  var STICKER_BY_ID = {};
  STICKERS.forEach(function (s) { STICKER_BY_ID[s.id] = s; });
  function stickerColorable(id) {
    var s = STICKER_BY_ID[id];
    return !!s && s.parts.some(function (p) { return p.f === 'c' || p.s === 'c'; });
  }
  function drawStickerArt(ctx, id, color, w, h) {
    var st = STICKER_BY_ID[id];
    if (!st) return;
    ctx.save();
    ctx.scale(w / 100, h / 100);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    st.parts.forEach(function (p) {
      var path = new global.Path2D(p.d);
      if (p.f) { ctx.fillStyle = p.f === 'c' ? color : p.f; ctx.fill(path); }
      if (p.s) { ctx.strokeStyle = p.s === 'c' ? color : p.s; ctx.lineWidth = p.w; ctx.stroke(path); }
    });
    ctx.restore();
  }
  function stickerSVG(id) {
    var st = STICKER_BY_ID[id];
    return '<svg viewBox="-4 -4 108 108" aria-hidden="true">' + st.parts.map(function (p) {
      return '<path d="' + p.d + '" fill="' + (p.f ? (p.f === 'c' ? st.color : p.f) : 'none') + '"' +
        (p.s ? ' stroke="' + (p.s === 'c' ? st.color : p.s) + '" stroke-width="' + p.w + '" stroke-linecap="round" stroke-linejoin="round"' : '') + '/>';
    }).join('') + '</svg>';
  }

  /* ---------------- frames ---------------- */
  var FRAME_STYLES = [
    { id: 'solid', name: 'Simple', d: { thickness: 4, color: '#ffffff', opacity: 100, radius: 0, spacing: 0, bg: '#ffffff' } },
    { id: 'rounded', name: 'Rounded', d: { thickness: 4, color: '#ffffff', opacity: 100, radius: 8, spacing: 0, bg: '#ffffff' } },
    { id: 'polaroid', name: 'Polaroid', d: { thickness: 4.5, color: '#f7f5ef', opacity: 100, radius: 0, spacing: 0, bg: '#f7f5ef' } },
    { id: 'vintage', name: 'Vintage', d: { thickness: 6, color: '#e9dbb8', opacity: 100, radius: 1.5, spacing: 0.6, bg: '#3f2f1e' } },
    { id: 'decorative', name: 'Decorative', d: { thickness: 7, color: '#1d2433', opacity: 100, radius: 0, spacing: 1, bg: '#c9a25a' } },
    { id: 'minimal', name: 'Minimalist', d: { thickness: 0.4, color: '#22242b', opacity: 100, radius: 0, spacing: 5, bg: '#ffffff' } },
    { id: 'film', name: 'Film', d: { thickness: 3, color: '#0d0d0f', opacity: 100, radius: 1, spacing: 0, bg: '#0d0d0f' } },
    { id: 'social', name: 'Social post', d: { thickness: 3, color: '#ffffff', opacity: 100, radius: 2, spacing: 0, bg: '#ffffff' } },
    { id: 'story', name: 'Story gradient', d: { thickness: 2.5, color: '#ff4f81', opacity: 100, radius: 6, spacing: 1.2, bg: '#ffffff' } }
  ];
  function frameDefaults(style) {
    var s = FRAME_STYLES[0];
    FRAME_STYLES.forEach(function (x) { if (x.id === style) s = x; });
    var out = { style: s.id, keepSize: false };
    for (var k in s.d) out[k] = s.d[k];
    return out;
  }
  /* Where the photo sits once a frame surrounds it.
     frame.keepSize: the picture keeps its size and the photo is trimmed to fit;
     otherwise the picture grows and the whole photo stays visible. */
  function frameLayout(pw, ph, frame) {
    if (!frame) return { W: pw, H: ph, x: 0, y: 0, w: pw, h: ph, pad: null };
    var m = Math.min(pw, ph);
    var t = frame.thickness / 100 * m, s = frame.spacing / 100 * m;
    var top = t, bottom = t, side = t;
    if (frame.style === 'polaroid') bottom = t * 4;
    if (frame.style === 'film') top = bottom = t + m * 0.075;
    if (frame.style === 'social') { top = t + m * 0.11; bottom = t + m * 0.13; }
    var pad = { l: Math.round(side + s), r: Math.round(side + s), t: Math.round(top + s), b: Math.round(bottom + s), s: Math.round(s) };
    if (frame.keepSize) {
      var w = Math.max(1, pw - pad.l - pad.r), h = Math.max(1, ph - pad.t - pad.b);
      return { W: pw, H: ph, x: pad.l, y: pad.t, w: w, h: h, pad: pad };
    }
    return { W: pw + pad.l + pad.r, H: ph + pad.t + pad.b, x: pad.l, y: pad.t, w: pw, h: ph, pad: pad };
  }
  /* The part of a pw×ph photo that fills a w×h window without stretching. */
  function coverRect(pw, ph, w, h) {
    var k = Math.max(w / pw, h / ph);
    var sw = w / k, sh = h / k;
    return { sx: (pw - sw) / 2, sy: (ph - sh) / 2, sw: sw, sh: sh, k: k };
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    if (r) ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    if (r) ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    if (r) ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    if (r) ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }
  function frameRadius(frame, G) { return frame.radius / 100 * Math.min(G.w, G.h); }

  /* Background and photo (the bottom of the stack). */
  function drawBase(ctx, G, frame, photo, pw, ph) {
    ctx.clearRect(0, 0, G.W, G.H);
    if (!frame) { ctx.drawImage(photo, 0, 0, G.W, G.H); return; }
    var r = frameRadius(frame, G), outer = r ? r + Math.min(G.pad.l, G.pad.t) * 0.5 : 0;
    ctx.save();
    ctx.beginPath(); roundRect(ctx, 0, 0, G.W, G.H, outer); ctx.clip();
    ctx.fillStyle = frame.bg; ctx.fillRect(0, 0, G.W, G.H);
    ctx.beginPath(); roundRect(ctx, G.x, G.y, G.w, G.h, r); ctx.clip();
    var c = coverRect(pw, ph, G.w, G.h);
    ctx.drawImage(photo, c.sx, c.sy, c.sw, c.sh, G.x, G.y, G.w, G.h);
    ctx.restore();
  }

  /* The border and its decorations: a layer of the stack. */
  function drawFrame(ctx, G, frame) {
    if (!frame) return;
    var W = G.W, H = G.H, s = G.pad.s, m = Math.min(G.w, G.h);
    var r = frameRadius(frame, G), outer = r ? r + Math.min(G.pad.l, G.pad.t) * 0.5 : 0;
    var ix = G.x - s, iy = G.y - s, iw = G.w + 2 * s, ih = G.h + 2 * s, ir = r ? r + s : 0;
    ctx.save();
    ctx.globalAlpha = frame.opacity / 100;
    ctx.beginPath();
    roundRect(ctx, 0, 0, W, H, outer);
    roundRect(ctx, ix, iy, iw, ih, ir);
    if (frame.style === 'story') {
      var g = ctx.createLinearGradient(0, H, W, 0);
      g.addColorStop(0, '#feb234'); g.addColorStop(0.5, frame.color); g.addColorStop(1, '#7b3cf0');
      ctx.fillStyle = g;
    } else ctx.fillStyle = frame.color;
    ctx.fill('evenodd');

    var u = m / 100;
    var thick = Math.min(G.pad.l, G.pad.t) - s;
    if (frame.style === 'vintage') {
      ctx.strokeStyle = 'rgba(92,62,28,.75)'; ctx.lineWidth = Math.max(1, thick * 0.07);
      ctx.beginPath(); roundRect(ctx, thick * 0.45, thick * 0.45, W - thick * 0.9, H - thick * 0.9, outer); ctx.stroke();
      // age speckles, at fixed places so every render is identical
      ctx.fillStyle = 'rgba(105,72,30,.35)';
      for (var i = 0; i < 260; i++) {
        var a = (i * 0.618034) % 1, b = (i * 0.754877) % 1, side = i % 4;
        var x = side < 2 ? a * W : (side === 2 ? b * thick : W - b * thick);
        var y = side < 2 ? (side === 0 ? b * thick : H - b * thick) : a * H;
        ctx.beginPath(); ctx.arc(x, y, Math.max(0.6, thick * 0.012 * (1 + i % 5)), 0, Math.PI * 2); ctx.fill();
      }
    } else if (frame.style === 'decorative') {
      ctx.strokeStyle = frame.bg; ctx.lineWidth = Math.max(1, thick * 0.06);
      [0.3, 0.62].forEach(function (f) {
        ctx.beginPath(); ctx.rect(thick * f, thick * f, W - 2 * thick * f, H - 2 * thick * f); ctx.stroke();
      });
      ctx.fillStyle = frame.bg;
      [[thick * 0.46, thick * 0.46], [W - thick * 0.46, thick * 0.46], [thick * 0.46, H - thick * 0.46], [W - thick * 0.46, H - thick * 0.46],
        [W / 2, thick * 0.46], [W / 2, H - thick * 0.46], [thick * 0.46, H / 2], [W - thick * 0.46, H / 2]].forEach(function (p) {
        var k = thick * 0.34;
        ctx.beginPath(); ctx.moveTo(p[0], p[1] - k); ctx.lineTo(p[0] + k, p[1]); ctx.lineTo(p[0], p[1] + k); ctx.lineTo(p[0] - k, p[1]); ctx.closePath(); ctx.fill();
      });
    } else if (frame.style === 'film') {
      var band = G.pad.t - s;
      var hw = u * 3.4, hh = band * 0.42, step = u * 6.4;
      ctx.fillStyle = '#e8e4da';
      var n = Math.max(1, Math.floor(W / step)), start = (W - n * step) / 2 + (step - hw) / 2;
      for (var k2 = 0; k2 < n; k2++) {
        [band * 0.16, H - band * 0.16 - hh].forEach(function (y) {
          ctx.beginPath(); roundRect(ctx, start + k2 * step, y, hw, hh, hw * 0.22); ctx.fill();
        });
      }
      ctx.fillStyle = '#f2a93b';
      ctx.font = '600 ' + Math.max(4, band * 0.22) + 'px ' + fontStack('mono');
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      for (var x2 = u * 4; x2 < W - u * 20; x2 += u * 46) {
        ctx.fillText('PRISM 400   ▸ ' + (12 + Math.round(x2 / (u * 46))), x2, H - band * 0.82 + band * 0.02);
      }
    } else if (frame.style === 'social') {
      var head = G.pad.t - s, foot = G.pad.b - s;
      var ink = luminance(frame.color) > 140 ? '#20222a' : '#ffffff';
      var av = head * 0.3, cy = head * 0.52, lx = G.pad.l + av;
      var grad = ctx.createLinearGradient(lx - av, cy + av, lx + av, cy - av);
      grad.addColorStop(0, '#f2b264'); grad.addColorStop(1, '#5b9dff');
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(lx, cy, av, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ink; ctx.globalAlpha *= 0.9;
      ctx.beginPath(); roundRect(ctx, lx + av * 1.6, cy - av * 0.6, W * 0.24, av * 0.42, av * 0.2); ctx.fill();
      ctx.globalAlpha *= 0.45;
      ctx.beginPath(); roundRect(ctx, lx + av * 1.6, cy + av * 0.18, W * 0.15, av * 0.32, av * 0.16); ctx.fill();
      ctx.globalAlpha = frame.opacity / 100;
      var iz = foot * 0.34, iy2 = H - foot * 0.62;
      ['heart', 'speech-round', 'arrow-curve'].forEach(function (id, j) {
        var st = STICKER_BY_ID[id];
        ctx.save(); ctx.translate(G.pad.l + j * iz * 1.6, iy2); ctx.scale(iz / 100, iz / 100);
        ctx.strokeStyle = ink; ctx.lineWidth = 8; ctx.lineJoin = ctx.lineCap = 'round';
        ctx.stroke(new global.Path2D(st.parts[0].d));
        ctx.restore();
      });
    } else if (frame.style === 'minimal') {
      ctx.strokeStyle = frame.color; ctx.lineWidth = Math.max(1, frame.thickness / 100 * m);
      ctx.beginPath(); roundRect(ctx, G.x - s * 0.45, G.y - s * 0.45, G.w + s * 0.9, G.h + s * 0.9, r ? r + s * 0.45 : 0); ctx.stroke();
    }
    ctx.restore();
  }
  function luminance(hex) {
    var n = parseInt(String(hex).slice(1), 16) || 0;
    return 0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255);
  }

  /* ---------------- text ---------------- */
  function fontString(e, px) {
    return (e.italic ? 'italic ' : '') + (e.bold ? '700 ' : '400 ') + px + 'px ' + fontStack(e.font);
  }
  function lineWidth(ctx, line, spacing) {
    if (!spacing) return ctx.measureText(line).width;
    var chars = Array.from(line), w = 0;
    for (var i = 0; i < chars.length; i++) w += ctx.measureText(chars[i]).width + (i ? spacing : 0);
    return w;
  }
  /* Size of a text block whose font size is px. */
  function measureText(ctx, e, px) {
    ctx.font = fontString(e, px);
    var spacing = e.letterSpacing * px;
    var lines = String(e.text).split('\n');
    var widths = lines.map(function (l) { return lineWidth(ctx, l, spacing); });
    var tw = Math.max.apply(null, widths.concat([px * 0.4]));
    var lh = px * e.lineHeight;
    var th = lh * (lines.length - 1) + px * 1.25;
    var padX = e.bg ? px * 0.35 : px * 0.12, padY = e.bg ? px * 0.18 : px * 0.04;
    return { lines: lines, widths: widths, tw: tw, th: th, lh: lh, spacing: spacing, padX: padX, padY: padY, w: tw + padX * 2, h: th + padY * 2 };
  }
  function paintText(ctx, e, px, M) {
    ctx.font = fontString(e, px);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round';
    if (e.bg) {
      ctx.save(); ctx.globalAlpha = e.bgOpacity / 100; ctx.fillStyle = e.bgColor;
      ctx.beginPath(); roundRect(ctx, 0, 0, M.w, M.h, px * 0.14); ctx.fill(); ctx.restore();
    }
    function run(line, x, y, op) {
      if (!M.spacing) { ctx[op](line, x, y); return; }
      Array.from(line).forEach(function (ch) { ctx[op](ch, x, y); x += ctx.measureText(ch).width + M.spacing; });
    }
    M.lines.forEach(function (line, i) {
      var slack = M.tw - M.widths[i];
      var x = M.padX + (e.align === 'right' ? slack : e.align === 'center' ? slack / 2 : 0);
      var y = M.padY + px * 0.64 + i * M.lh;
      if (e.stroke > 0) {
        ctx.strokeStyle = e.strokeColor;
        // a solid letter covers the inner half of its outline
        ctx.lineWidth = e.stroke * px * (e.hollow ? 1 : 2);
        run(line, x, y, 'strokeText');
      }
      if (!e.hollow) { ctx.fillStyle = e.color; run(line, x, y, 'fillText'); }
      var bars = [];
      if (e.underline) bars.push(y + px * 0.46);
      if (e.strike) bars.push(y + px * 0.04);
      bars.forEach(function (by) {
        if (e.stroke > 0) { ctx.strokeStyle = e.strokeColor; ctx.lineWidth = e.stroke * px; ctx.strokeRect(x, by - px * 0.035, M.widths[i], px * 0.07); }
        ctx.fillStyle = e.hollow ? e.strokeColor : e.color;
        if (M.widths[i] > 0) ctx.fillRect(x, by - px * 0.035, M.widths[i], px * 0.07);
      });
    });
  }

  /* ---------------- elements ---------------- */
  var measureCanvas = null;
  function makeCanvas(w, h) {
    var c = global.document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  /* Box of an element (before rotation) in the pixels of a W×H picture. */
  function elementBox(e, W, H) {
    var m = Math.min(W, H), cx = e.x * W, cy = e.y * H;
    if (e.type === 'sticker') {
      var k = Math.sqrt(e.stretch || 1);
      return { cx: cx, cy: cy, w: e.size * m * k, h: e.size * m / k };
    }
    if (!measureCanvas) measureCanvas = makeCanvas(8, 8);
    // measured at a fixed size and scaled, so preview and export lay out alike
    var M = measureText(measureCanvas.getContext('2d'), e, 100), f = e.size * m / 100;
    return { cx: cx, cy: cy, w: M.w * f, h: M.h * f };
  }
  var SPRITE_MAX = 4096;
  function spriteKey(e, w, h) {
    var copy = {};
    for (var k in e) if (!/^(id|name|x|y|rot|opacity|visible|locked|size|stretch|shadow.*)$/.test(k)) copy[k] = e[k];
    return JSON.stringify(copy) + '|' + Math.round(w) + 'x' + Math.round(h);
  }
  /* The element drawn once on its own canvas; moving and rotating reuse it. */
  function sprite(e, box, cache) {
    var key = spriteKey(e, box.w, box.h);
    if (cache && cache[e.id] && cache[e.id].key === key) return cache[e.id];
    // room for outlines and italic overhang
    var m = e.type === 'text' ? box.h / Math.max(1, String(e.text).split('\n').length) * 0.3 : Math.min(box.w, box.h) * 0.06;
    var lw = box.w + 2 * m, lh = box.h + 2 * m;
    var q = Math.min(1, SPRITE_MAX / Math.max(lw, lh));
    var c = makeCanvas(Math.max(1, Math.ceil(lw * q)), Math.max(1, Math.ceil(lh * q)));
    var g = c.getContext('2d');
    g.scale(q, q); g.translate(m, m);
    if (e.type === 'sticker') drawStickerArt(g, e.sticker, e.color, box.w, box.h);
    else {
      if (!measureCanvas) measureCanvas = makeCanvas(8, 8);
      var M = measureText(measureCanvas.getContext('2d'), e, 100), f = box.w / M.w;
      g.scale(f, f);
      paintText(g, e, 100, M);
    }
    var out = { key: key, canvas: c, w: c.width / q, h: c.height / q };
    if (cache) cache[e.id] = out;
    return out;
  }
  function drawElement(ctx, e, W, H, cache) {
    var box = elementBox(e, W, H), sp = sprite(e, box, cache);
    ctx.save();
    ctx.translate(box.cx, box.cy);
    ctx.rotate(e.rot * Math.PI / 180);
    ctx.globalAlpha = e.opacity / 100;
    if (e.type === 'text' && e.shadow) {
      // shadow values are in canvas pixels, whatever the transform
      var px = e.size * Math.min(W, H);
      ctx.shadowColor = e.shadowColor;
      ctx.shadowBlur = e.shadowBlur * px;
      ctx.shadowOffsetX = e.shadowX * px;
      ctx.shadowOffsetY = e.shadowY * px;
      // a second pass makes a glow read as light
      if (!e.shadowX && !e.shadowY) ctx.drawImage(sp.canvas, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
    }
    ctx.drawImage(sp.canvas, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
    ctx.restore();
  }

  /* Draw the whole composition on ctx (already sized G.W × G.H). */
  function compose(ctx, G, creative, photo, pw, ph, cache) {
    var frameLayer = visibleFrame(creative);
    var frame = frameLayer && frameLayer.frame;
    drawBase(ctx, G, frame, photo, pw, ph);
    creative.layers.forEach(function (l) {
      if (!l.visible) return;
      if (l.type === 'frame') drawFrame(ctx, G, l.frame);
      else drawElement(ctx, l, G.W, G.H, cache);
    });
  }
  function visibleFrame(creative) {
    for (var i = 0; i < creative.layers.length; i++) {
      if (creative.layers[i].type === 'frame' && creative.layers[i].visible) return creative.layers[i];
    }
    return null;
  }

  /* Point (picture pixels) inside a rotated element box? */
  function toLocal(box, rot, x, y) {
    var a = -rot * Math.PI / 180, dx = x - box.cx, dy = y - box.cy;
    return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
  }
  function hitTest(layers, x, y, W, H, slop) {
    for (var i = layers.length - 1; i >= 0; i--) {
      var l = layers[i];
      if (l.type === 'frame' || !l.visible || l.locked) continue;
      var box = elementBox(l, W, H), p = toLocal(box, l.rot, x, y);
      if (Math.abs(p[0]) <= box.w / 2 + (slop || 0) && Math.abs(p[1]) <= box.h / 2 + (slop || 0)) return l;
    }
    return null;
  }

  /* Move layer id within the stack: 'up', 'down', 'front', 'back'. */
  function reorder(layers, id, how) {
    var i = layers.findIndex(function (l) { return l.id === id; });
    if (i < 0) return layers;
    var j = how === 'up' ? i + 1 : how === 'down' ? i - 1 : how === 'front' ? layers.length - 1 : 0;
    j = clamp(j, 0, layers.length - 1);
    if (i === j) return layers;
    var out = layers.slice();
    out.splice(j, 0, out.splice(i, 1)[0]);
    return out;
  }

  /* ---------------- collage ---------------- */
  /* Cells are [x, y, w, h] in a unit square. */
  function grid(cols, rows) {
    var out = [];
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) out.push([c / cols, r / rows, 1 / cols, 1 / rows]);
    return out;
  }
  var T = 1 / 3;
  var LAYOUTS = [
    { id: '2h', name: 'Side by side', group: 'Two', cells: grid(2, 1) },
    { id: '2v', name: 'Stacked', group: 'Two', cells: grid(1, 2) },
    { id: '2a', name: 'Wide + narrow', group: 'Two', cells: [[0, 0, 2 * T, 1], [2 * T, 0, T, 1]] },
    { id: '3h', name: 'Three columns', group: 'Three', cells: grid(3, 1) },
    { id: '3v', name: 'Three rows', group: 'Three', cells: grid(1, 3) },
    { id: '3l', name: 'Large left', group: 'Three', cells: [[0, 0, 0.62, 1], [0.62, 0, 0.38, 0.5], [0.62, 0.5, 0.38, 0.5]] },
    { id: '3t', name: 'Large top', group: 'Three', cells: [[0, 0, 1, 0.62], [0, 0.62, 0.5, 0.38], [0.5, 0.62, 0.5, 0.38]] },
    { id: '4g', name: 'Grid 2×2', group: 'Four', cells: grid(2, 2) },
    { id: '4t', name: 'Hero + three', group: 'Four', cells: [[0, 0, 1, 0.66], [0, 0.66, T, 0.34], [T, 0.66, T, 0.34], [2 * T, 0.66, T, 0.34]] },
    { id: '4h', name: 'Four columns', group: 'Four', cells: grid(4, 1) },
    { id: '4a', name: 'Staggered', group: 'Four', cells: [[0, 0, 0.5, 0.62], [0.5, 0, 0.5, 0.38], [0.5, 0.38, 0.5, 0.62], [0, 0.62, 0.5, 0.38]] },
    { id: '6g', name: 'Grid 3×2', group: 'Six', cells: grid(3, 2) },
    { id: '6v', name: 'Grid 2×3', group: 'Six', cells: grid(2, 3) },
    { id: '6a', name: 'Feature + five', group: 'Six', cells: [[0, 0, 2 * T, 2 * T], [2 * T, 0, T, T], [2 * T, T, T, T], [0, 2 * T, T, T], [T, 2 * T, T, T], [2 * T, 2 * T, T, T]] },
    { id: '9g', name: 'Grid 3×3', group: 'Grid', cells: grid(3, 3) }
  ];
  function layoutById(id) {
    for (var i = 0; i < LAYOUTS.length; i++) if (LAYOUTS[i].id === id) return LAYOUTS[i];
    return LAYOUTS[0];
  }
  var ASPECTS = [['1:1', 1, 1], ['4:5', 4, 5], ['3:4', 3, 4], ['9:16', 9, 16], ['4:3', 4, 3], ['3:2', 3, 2], ['16:9', 16, 9]];
  function collageSize(c) {
    var a = ASPECTS[0];
    ASPECTS.forEach(function (x) { if (x[0] === c.aspect) a = x; });
    var k = c.size / Math.max(a[1], a[2]);
    return { w: Math.round(a[1] * k), h: Math.round(a[2] * k) };
  }
  function newCell() { return { img: null, zoom: 1, px: 0.5, py: 0.5, bg: null }; }
  function newCollage(layout) {
    var c = { layout: layout || '4g', aspect: '1:1', size: 2400, gap: 2, radius: 0, bg: '#ffffff', cellBg: '#d9dbe0', cells: [] };
    while (c.cells.length < 9) c.cells.push(newCell());
    return c;
  }
  /* Pixel rectangles of the cells of the current layout on a W×H collage. */
  function cellRects(c, W, H) {
    var gap = c.gap / 100 * Math.min(W, H), aw = W - gap, ah = H - gap;
    return layoutById(c.layout).cells.map(function (u) {
      var x = Math.round(gap / 2 + u[0] * aw + gap / 2), y = Math.round(gap / 2 + u[1] * ah + gap / 2);
      var x2 = Math.round(gap / 2 + (u[0] + u[2]) * aw - gap / 2), y2 = Math.round(gap / 2 + (u[1] + u[3]) * ah - gap / 2);
      return { x: x, y: y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
    });
  }
  /* The part of an iw×ih image shown in a cell: always fills it, never stretched.
     px, py = 0..1 position of the window within the image. */
  function cellSource(cell, iw, ih, rect) {
    var k = Math.max(rect.w / iw, rect.h / ih) * clamp(cell.zoom, 1, 6);
    var sw = Math.min(iw, rect.w / k), sh = Math.min(ih, rect.h / k);
    return { sx: (iw - sw) * clamp(cell.px, 0, 1), sy: (ih - sh) * clamp(cell.py, 0, 1), sw: sw, sh: sh, k: k };
  }
  function drawCollage(ctx, c, W, H, getImage) {
    ctx.save();
    ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
    var radius = c.radius / 100 * Math.min(W, H);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    cellRects(c, W, H).forEach(function (r, i) {
      var cell = c.cells[i], img = cell.img && getImage(cell.img);
      ctx.save();
      ctx.beginPath(); roundRect(ctx, r.x, r.y, r.w, r.h, radius); ctx.clip();
      ctx.fillStyle = cell.bg || c.cellBg; ctx.fillRect(r.x, r.y, r.w, r.h);
      if (img) {
        var s = cellSource(cell, img.width, img.height, r);
        ctx.drawImage(img, s.sx, s.sy, s.sw, s.sh, r.x, r.y, r.w, r.h);
      }
      ctx.restore();
    });
    ctx.restore();
  }

  global.PhotoCreative = {
    FONTS: FONTS, fontStack: fontStack, TEXT_DEFAULTS: TEXT_DEFAULTS, TEXT_PRESETS: TEXT_PRESETS,
    CATEGORIES: CATEGORIES, STICKERS: STICKERS, STICKER_BY_ID: STICKER_BY_ID,
    stickerColorable: stickerColorable, stickerSVG: stickerSVG, drawStickerArt: drawStickerArt,
    FRAME_STYLES: FRAME_STYLES, frameDefaults: frameDefaults, frameLayout: frameLayout, coverRect: coverRect,
    visibleFrame: visibleFrame, compose: compose, elementBox: elementBox, drawElement: drawElement,
    measureText: measureText, toLocal: toLocal, hitTest: hitTest, reorder: reorder,
    LAYOUTS: LAYOUTS, layoutById: layoutById, ASPECTS: ASPECTS, newCollage: newCollage, newCell: newCell,
    collageSize: collageSize, cellRects: cellRects, cellSource: cellSource, drawCollage: drawCollage
  };
})(typeof window !== 'undefined' ? window : globalThis);
