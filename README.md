# Prism — Offline Photo Editor

A complete, premium photo editor that runs **100% locally in your browser**.
No AI, no machine learning, no servers, no accounts, no tracking.
Every effect is a classical image-processing algorithm (bilateral
smoothing, colour quantisation, Sobel edge detection, halftone screening,
tone curves, duotone mapping…) running on your own device.

**Your photographs never leave the tab.**

## Quick start

Open `index.html` from any static host — or just serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

No build step, no dependencies, no backend. Vanilla HTML/CSS/JavaScript.

### Deploying on GitHub Pages

1. Push this repository to GitHub.
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch**
   (branch `main`, folder `/ (root)`).
3. Your editor is live at
   `https://<user>.github.io/<repo>/` — and, once loaded there, works
   fully offline as an installable PWA.

## What's inside

| Area | Details |
|---|---|
| **Pro Looks (v1.2)** | **30 looks** in 5 categories: Pro Cinematic, Pro Portrait, Pro Film & Vintage, Pro Aesthetic, Pro Artistic. Built from local tone mapping and relighting, 3D-LUT tone curves with selective colour, bloom / halation / anamorphic flare, soft focus, film grain, dust, light leaks, skin-aware smoothing and painterly renderers (oil, brush strokes, watercolour, ink wash, gouache, chalk). |
| **Preset library** | **145 presets** in 15 categories: the 30 Pro Looks above plus the 115 from v1.1, unchanged: Modern Digital Illustration (18), Painting (15, incl. Thick Brush, Palette Knife, Fine Art, Dreamy, Classical), Cinematic (10), Vintage & Retro (10), Portrait (10), Colour (10), Black & White (7), Creative Effects (10), Watercolor (10, incl. Ink & Watercolor), Artistic Filters (15: Pencil Sketch, Charcoal, Ink, Pastel, Colored Pencil, Crosshatch, Halftone Art, Pop Art, Duotone Art, Neon Illustration, Vintage Poster, Abstract Color, Dream Art, Soft Fantasy, Artistic Grain). Thumbnails are re-rendered locally from *your* photo (or the built-in sample) so you see the actual look before applying. |
| **Mobile & tablet** | Dedicated phone layout: bottom navigation, bottom-sheet panels, horizontally swipeable preset strip, large touch targets and slider thumbs, collapsible adjustment groups, full-screen preview (button or double-click), pinch-to-zoom, drag-to-pan when zoomed, double-tap fit/100%, safe-area insets, no horizontal overflow. Tablets get an adaptive intermediate layout. |
| **Offline & sharing** | Online/Offline indicator plus an "Offline ready ✓" chip once the service worker has cached the full app shell (HTML/CSS/JS incl. presets & worker, icons, manifest). New versions wait behind a banner — reloading is your choice, your session is never interrupted. On mobile, Export offers the native share sheet (Save to Photos/Files) with automatic download fallback. |
| **Preset strength** | Every preset blends smoothly from 0% (original) to 100% (full effect). Switch presets freely — editing is non-destructive. |
| **Manual adjustments** | 24 sliders, all live: Exposure, Brightness, Contrast, Highlights, Shadows, Whites, Blacks, Fade/Matte, Saturation, Vibrance, Temperature, Tint, Sharpness, Clarity, Blur, Noise, Grain, Vignette, Red/Green/Blue channels, Hue Shift, HSL Saturation, Colour Balance. Each has a numeric field and an individual reset. |
| **Effects & filters** | Posterize levels, edge lines, sketch/pencil, halftone dots, monochrome, sepia and glow overlays that stack on any preset, plus 10 one-tap quick filters. |
| **Crop & rotate** | Interactive crop box (drag to draw, corners to resize, drag to move) with Free / 1:1 / 4:3 / 3:2 / 16:9 / Portrait aspect locks, rotate ±90°, flip horizontal/vertical. |
| **Before / After** | Hold-to-compare button (or hold `Space`), draggable split-slider comparison, and side-by-side mode. The original is always intact. |
| **My Presets** | Save any combination (base preset + strength + all sliders + effects) with your own name/category. Stored in `localStorage` on this device only. |
| **Import** | JPEG, PNG, WebP, BMP via file picker, drag-and-drop anywhere, or paste from clipboard. Shows file name, dimensions and size. |
| **Export** | JPEG / PNG / WebP at original resolution or 75/50/25%/custom width, with quality control and a custom file name. Re-rendered fresh at full resolution from your untouched original — never a screenshot. |
| **Undo / redo** | 60-step history for presets, sliders, crop, rotate and resets (`Ctrl+Z` / `Ctrl+Y`). |
| **Extras** | Live RGB histogram, zoom fit/100%/slider steps, image info panel, keyboard shortcuts, responsive drawers for tablets/phones, printable sample photo generated in-code. |

## Sample photo

No photo handy? Click **Sample** — a mountain-lake sunset is drawn
procedurally with Canvas 2D (`js/sample.js`), so the editor is fully
explorable offline with zero bundled image files. Preset thumbnails are
also generated from this scene until you load your own image.

## Architecture

```
index.html          App shell (toolbar, rail, panels, workspace, inspector, modals)
css/styles.css      Dark studio theme, responsive layout, no webfonts (offline-safe)
js/presets.js       The 145-preset library: name, category, params + fx descriptors
js/worker.js        Off-thread preview renderer for heavy effects (same engine, main-thread fallback)
js/looks.js         Pro Look renderers (DOM-free, resolution-independent)
js/engine.js        Classical processing engine (pure, DOM-free, unit-testable)
js/sample.js        Procedural sample photograph
js/app.js           Controller: state, history, rendering pipeline, crop, compare,
                    thumbnails, custom presets, import/export, keyboard, PWA wiring
sw.js               Service worker: cache-first app shell for offline use
manifest.webmanifest PWA manifest + icons in icons/
tests/              Headless test suites (see below)
```

**Non-destructive pipeline.** The original pixels are kept untouched in
memory; only parameters are stored. Rendering is two-stage:

1. `stageFx` — preset special effects (bilateral smoothing, posterize,
   pixelate, colour grades like teal-&-orange / cross-processing /
   duotone / sepia / mono, halftone, canvas texture, Sobel edge & sketch).
   Cached per *(image, geometry, preset, strength)*; the bilateral layer
   is itself cached across strength-slider drags.
2. `stageAdjust` — per-pixel adjustments + grain/noise/vignette, then
   unsharp (sharpness/clarity), glow and blur. Cheap enough to run on
   every slider tick.

**Pro Looks.** Each is a single recipe (`fx.look`) rendered by `js/looks.js`
at the start of `stageFx`, then blended by preset strength, so 0% is exactly the
original and sliders, filters and crop keep working on top. Radii and texture
sizes are proportional to the image, which keeps thumbnails, preview and export
consistent. Painterly looks analyse the image at a fixed working size, so very
large exports are softer in fine detail than the source. Skin smoothing and
flares are classical colour and brightness tests, not face or object detection:
skin-coloured surfaces are softened too, and portrait lighting is placed by
position in the frame. "CapCut-inspired" refers to the style families only; no
third-party filters, LUTs or assets are included.

Previews render at ≤1600 px (1100 px on phones, for fluid touch
sliders); export re-runs both stages at full resolution. Heavy-effect
previews (bilateral/halftone) are offloaded to `js/worker.js` when
available so the UI never stalls. This keeps sliders fluid while
exports stay pristine.

## Privacy & offline guarantee

- No network calls of any kind after the shell is cached (the service
  worker only ever caches this app's own same-origin files).
- No analytics, telemetry, cookies, or accounts.
- Custom presets live in `localStorage`; photos never leave the device.
- Works from `file://` too (storage-supported features degrade gracefully).

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl/⌘ + O` | Open image |
| `Ctrl/⌘ + S` | Export dialog |
| `Ctrl/⌘ + Z` / `Ctrl/⌘ + Y` | Undo / redo |
| `Space` (hold) | Peek at original |
| `+` `−` `0` `1` | Zoom in / out / fit / 100% |
| `Esc` | Cancel crop / close dialog |

## Tests

```bash
npm test            # engine checks: every one of the 145 presets
                    # transforms pixels distinctly, mono really is
                    # greyscale, posterize quantises, adjustments are
                    # monotonic, strength 0% = original, palette/crosshatch/
                    # blotch/light-leak/charcoal fx behave, the render
                    # worker answers correctly, SW audit (v3 cache,
                    # session-safe updates, precache list)…
npm i --no-save jsdom && npm run test:dom
                    # end-to-end UI checks in a headless DOM: sample load,
                    # preset apply, sliders → undo, rotate, split compare,
                    # crop apply, save/apply/delete custom preset, export,
                    # mobile nav, offline indicator, collapsible groups,
                    # fullscreen preview, new Watercolor/Artistic categories…
```

## Tech notes

- Vanilla JavaScript + Canvas 2D. No libraries, no fonts, no CDNs —
  the app is identical offline and online by construction.
- WebP export uses `canvas.toBlob('image/webp')`; browsers without WebP
  encoding fall back gracefully (noted in a toast).
- Large images: preview work is downscaled; a 24 MP export may take a
  few seconds for bilateral presets (a progress overlay explains).
