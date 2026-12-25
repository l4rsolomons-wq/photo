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
| **Android app (v2.4)** | Installable APK (Capacitor) plus the installable PWA: offline, no Google Play Services, no permissions requested. Built for Android 10 / EMUI 10.1 phones with 4 GB RAM. See *Android app* below and `README_ANDROID.md`. |
| **Fabric & Veil Studio (v2.3)** | Texture enhancement, satin/silk sheen, velvet depth, lace & embroidery, fold depth and a Veil Studio (soft veil, bridal glow, veil detail) with ten adjustable presets and painted/subject/background scoping. See *Fabric, Atmosphere and Body Contouring* below. |
| **Atmosphere Studio (v2.3)** | Mask-selective soft focus, film halation, bloom and a movable-centre vignette with ten adjustable presets. Real image processing on blurred highlight planes — not colour overlays. See below. |
| **Body Contouring Studio (v2.3)** | Brush-based localized reshaping (push / pull / expand / contract / restore) with smooth falloff, edge protection and optional subject-only restriction. You choose every area — no automatic body detection. See below. |
| **Lighting Studio (v2.1)** | Highlight sheen, shadow depth and directional light with ten adjustable presets. See *Lighting Studio* below. |
| **HSL Color Mixer (v1.9)** | Hue, saturation and luminance for eight colour ranges, under **Adjust → HSL Mixer**. See *HSL Color Mixer* below. |
| **Skin Retouching (v1.8)** | Paint to even skin tone and soften blemishes while keeping texture (frequency separation). See *Skin Retouching* below. |
| **Dodge & Burn (v1.7)** | Paint to lighten or darken shadows, midtones or highlights. See *Dodge and Burn* below. |
| **RGB Curves (v1.6)** | Combined, red, green and blue tone curves with a touch-friendly editor. See *RGB Curves* below. |
| **Retouch (v1.4)** | Healing brush, clone stamp, selective-editing brush, linear and radial gradients, and focus & blur. See *Retouching and selective editing* below. |
| **Creative Studio (v1.5)** | Text, layers, stickers, frames and a collage maker. See *Creative Studio* below. |
| **Enhance (v1.3)** | Histogram-based Auto Enhance, 8 one-click profiles, 0–100% strength and 15 sliders with individual reset. See below. |
| **Resize (v1.3)** | Size presets for WhatsApp, social media, desktop wallpapers and general use, custom width / height / percentage, five fit modes, three resampling qualities. See below. |
| **Pro Looks (v1.2)** | **30 looks** in 5 categories: Pro Cinematic, Pro Portrait, Pro Film & Vintage, Pro Aesthetic, Pro Artistic. Built from local tone mapping and relighting, 3D-LUT tone curves with selective colour, bloom / halation / anamorphic flare, soft focus, film grain, dust, light leaks, skin-aware smoothing and painterly renderers (oil, brush strokes, watercolour, ink wash, gouache, chalk). |
| **Preset library** | **145 presets** in 15 categories: the 30 Pro Looks above plus the 115 from v1.1, unchanged: Modern Digital Illustration (18), Painting (15, incl. Thick Brush, Palette Knife, Fine Art, Dreamy, Classical), Cinematic (10), Vintage & Retro (10), Portrait (10), Colour (10), Black & White (7), Creative Effects (10), Watercolor (10, incl. Ink & Watercolor), Artistic Filters (15: Pencil Sketch, Charcoal, Ink, Pastel, Colored Pencil, Crosshatch, Halftone Art, Pop Art, Duotone Art, Neon Illustration, Vintage Poster, Abstract Color, Dream Art, Soft Fantasy, Artistic Grain). Thumbnails are re-rendered locally from *your* photo (or the built-in sample) so you see the actual look before applying. |
| **Mobile & tablet** | Up to 1024 px wide, tool panels are bottom sheets (portrait) or a side column (landscape) that sit beside the photo and never cover it. Every tool is on a bottom bar or side bar, with expand and close buttons on each sheet, a swipeable preset strip, 44 px controls, sliders that a vertical swipe scrolls past, pinch-to-zoom, pan, double-tap, full preview and safe-area insets. See *Screen sizes* below. |
| **Offline & sharing** | Online/Offline indicator plus an "Offline ready ✓" chip once the service worker has cached the full app shell (HTML/CSS/JS incl. presets & worker, icons, manifest). New versions wait behind a banner — reloading is your choice, your session is never interrupted. On mobile, Export offers the native share sheet (Save to Photos/Files) with automatic download fallback. |
| **Preset strength** | Every preset blends smoothly from 0% (original) to 100% (full effect). Switch presets freely — editing is non-destructive. |
| **Manual adjustments** | 24 sliders, all live: Exposure, Brightness, Contrast, Highlights, Shadows, Whites, Blacks, Fade/Matte, Saturation, Vibrance, Temperature, Tint, Sharpness, Clarity, Blur, Noise, Grain, Vignette, Red/Green/Blue channels, Hue Shift, HSL Saturation, Colour Balance. Each has a numeric field and an individual reset. |
| **Effects & filters** | Posterize levels, edge lines, sketch/pencil, halftone dots, monochrome, sepia and glow overlays that stack on any preset, plus 10 one-tap quick filters. |
| **Crop & rotate** | Interactive crop box (drag to draw, corners to resize, drag to move) with Free / 1:1 / 4:3 / 3:2 / 16:9 / Portrait aspect locks, rotate ±90°, flip horizontal/vertical. |
| **Before / After** | Hold-to-compare button (or hold `Space`), draggable split-slider comparison, and side-by-side mode. The original is always intact. |
| **My Presets** | Save any combination (base preset + strength + all sliders + effects) with your own name/category. Stored in `localStorage` on this device only. |
| **Import** | JPEG, PNG, WebP, BMP via file picker, drag-and-drop anywhere, or paste from clipboard. Shows file name, dimensions and size. |
| **Export** | JPEG / PNG / WebP with quality control, presets (Maximum Quality, High Quality, Balanced, Small File, WhatsApp Optimized), output size at 100/75/50/25%/custom width, custom file name, estimated and actual file size. Re-rendered from your untouched original — never a screenshot. |
| **Undo / redo** | 60-step history for presets, sliders, crop, rotate and resets (`Ctrl+Z` / `Ctrl+Y`). |
| **Extras** | Live RGB histogram, zoom fit/100%/slider steps, image info panel, keyboard shortcuts, responsive drawers for tablets/phones, printable sample photo generated in-code. |

## Enhance, Resize and Export (v1.3)

### Enhancement
Runs **after crop and before the preset**, so it stacks with presets, filters
and effects. It is separate from the Adjust panel, which styles the result.

- **Auto Enhance** reads the luminance histogram (percentiles, spread, clipped
  shadows / highlights), estimates the colour cast from near-neutral pixels and
  measures colourfulness and the share of skin-coloured pixels. From that it
  sets exposure, whites, blacks, shadows, highlights, contrast, white balance,
  vibrance / saturation, clarity and sharpness. Corrections are capped, and
  white balance and saturation are restrained on skin tones.
- **Profiles:** Auto Enhance, Natural, Bright & Clear, HDR Style (single-image
  tone compression, not multi-exposure HDR), Portrait, Landscape, Low-Light
  Recovery, Sharpen Details.
- **Algorithms:** highlight-safe exposure curve; shadows / highlights applied to
  an edge-preserving base layer; guided-filter luminance plus chroma noise
  reduction; local-contrast clarity; cored, halo-limited unsharp mask; vibrance
  that protects saturated and skin colours.
- Strength 0% is pixel-identical to the unenhanced photo.

### Resizing

| Group | Presets |
|---|---|
| WhatsApp | Profile 640×640, Profile HD 1080×1080, Group Icon 640×640, Chat Wallpaper 720×1280, Wallpaper HD 1080×1920, Status 1080×1920, Sharing Image (longest side ≤1600, keeps ratio) |
| Social media | Instagram Square 1080×1080, Portrait 1080×1350, Story 1080×1920, Facebook Cover 851×315 |
| Desktop wallpapers | 1280×720, 1920×1080, 2560×1440, 3840×2160 |
| General | 640×480, 800×600, 1024×768, 1280×720, 1920×1080, custom |

These are practical export sizes, **not official platform specifications**;
apps may re-compress or re-crop.

Fit modes: **Resize — maintain aspect ratio** (fits inside width × height),
**Crop to fit** (target shape, never enlarges), **Fill and crop** (exact size),
**Fit without cropping** (exact size, chosen background colour) and **Stretch**
(warns about distortion; never a default). Profile presets show a circular crop
preview; wallpaper and status presets show a device-style preview.

Resampling: **Fast** (bilinear), **Balanced** (Catmull-Rom bicubic) or
**High quality** (Lanczos-3 in linear light, default), with premultiplied alpha.
Custom sizes are limited to 8192 px per side and 40 megapixels.

The **estimated** file size is extrapolated from the preview; the **actual**
size appears after *Measure* or an export.

## Retouching and selective editing (v1.4)

Open **Retouch** in the side rail or bottom bar. Undo, Redo, Cancel (discard
this tool's changes) and Done are at the top of the panel; `Esc` cancels the
stroke in progress.

| Tool | What it does |
|---|---|
| **Healing brush** | Size, hardness, strength. Copies a nearby patch when its surroundings match closely; otherwise blends the surrounding colours and adds only fine grain. |
| **Clone stamp** | Tap *Set source* (or Alt-click), then paint. Size, hardness, opacity, aligned / non-aligned, source crosshair. |
| **Selective brush** | Paint or erase a selection (several allowed, each invertible), then exposure, brightness, contrast, saturation, temperature, tint, highlights, shadows, clarity, sharpness and blur. The selection stays editable. |
| **Gradients** | Linear and radial: move, size, rotate, feather, invert, amount; editable at any time. |
| **Focus & blur** | Gaussian, background (paint the subject to keep), radial focus, linear focus, tilt-shift; previewed live. |

Order of processing: original → heal / clone → crop / rotate → enhance → preset
→ adjustments → selections and gradients → focus blur → resize. Strokes are
stored in original-photo pixels, so they stay attached through crop, rotate and
resize, and the original is never modified.

**Limits.** Healing is for small flaws: use a brush just larger than the mark.
It does not remove large or complex objects, and an edge or pattern running
through a flaw may come out soft (use the clone stamp there). There is no
automatic subject detection, so background blur needs the subject painted.
Clone and heal edits on very large photos take a second or two to apply.

## Creative Studio (v1.5)

Open **Create** in the left rail or bottom bar. Everything is drawn on your device; there are no downloaded fonts, sticker services or uploads.

| Tool | What it does |
|---|---|
| **Text** | Any number of text boxes. Eight styles (Basic, Bold title, Elegant, Modern, Vintage, Neon, Shadowed, Outline), eight system font families, size, bold, italic, underline, strikethrough, alignment, line and letter spacing, colour, opacity, background, outline and shadow. |
| **Stickers** | Built-in vector stickers in eight categories, with size, rotation, opacity, stretch and (where it applies) colour. |
| **Frames** | Nine styles with thickness, colour, opacity, corner radius, inner spacing and background colour. |
| **Collage** | Layouts for 2, 3, 4, 6 and 9 photos. Per cell: add, replace, remove, zoom, drag to reposition and background colour. Spacing, corner radius, shape and export size for the whole collage. |
| **Layers** | Select, rename, hide, lock, duplicate, delete and reorder. |

On the photo: drag to move, drag a corner to resize, drag the amber knob to rotate. Arrow keys nudge (Shift for 10×), Delete removes, Escape deselects.

How it fits with the rest of the editor:

- Creative items sit **on top of** the finished photo and are positioned relative to the output picture. Cropping or rotating the photo changes what is under them; they do not turn with it.
- A frame enlarges the picture. If an exact resize size is set, the frame fits inside it.
- A collage behaves as the photo: presets, adjustments, effects and retouching apply to the whole collage, not to single cells.
- Undo/redo covers creative changes. Switching tools keeps them.
- **Nothing creative is saved between sessions.** Export before closing or reloading. Saved looks under *Mine* store photo adjustments (including curves) only.

## RGB Curves (v1.6)

Open **Adjust** and switch from **Sliders** to **Curves**.

- Four curves: **RGB** (all colours), **Red**, **Green** and **Blue**. A dot marks a changed curve, and the other changed curves show faintly behind the one being edited.
- Tap or click the graph to add a point and drag to shape it. Double-tap a point, or use **Delete point**, to remove it. The two end points can be moved (to set black and white levels) but not removed. Each curve holds up to 16 points.
- **Input / Output** show the selected point and accept exact values. With the graph focused, arrow keys nudge the point (Shift for 10×) and Delete removes it.
- **Reset channel** and **Reset all curves**. Every change is one undo step, and the header **Reset** clears curves too.
- Curves run after the presets, sliders and effects, and before retouching: the RGB curve first, then each channel curve. Preview, thumbnails and export use the same function.
- Looks saved under *Mine* include curves. Applying a look saved before v1.6 gives straight curves. Curves are not kept between sessions unless saved in a look.

## Dodge and Burn (v1.7)

Open **Retouch** and choose **Dodge** (lighten) or **Burn** (darken), then paint on the photo.

| Control | What it does |
|---|---|
| **Shadows / Midtones / Highlights** | Which tones respond most. Each is a smooth curve, so neighbouring tones change a little too. |
| **Brush size, Softness** | Size relative to the photo, and how far the edge feathers. |
| **Exposure** | The most one stroke can change. |
| **Flow** | How quickly paint builds up towards that. Going over an area again, or adding strokes, builds further, never past the full-strength curve. |
| **Pen pressure** | With a pen, pressure scales the flow. Mouse and finger paint at the set flow. |

- The effect shows while you paint. Dodge and Burn remember their own settings.
- Each stroke is listed with a remove button; **Clear Dodge & Burn** removes them all. **Undo/redo** covers every step, **Cancel** drops what this tool session added.
- Non-destructive: only strokes are stored, in original-photo positions, so they follow crop, rotate and resize.
- Black stays black and white stays white, so a burn cannot recover or grey a blown-out area.
- Runs after presets, sliders, curves, selections and gradients, and before focus blur. Preview and export use the same code.
- Like other retouching, strokes are not saved in *Mine* looks or between sessions.

## Preview and export (v1.9.1)

The preview and the export now run the same number of smoothing passes, so Oil Painting and the other 36 smoothing presets export exactly what you see when the photo fits the preview (longest side up to 1600 px on most desktops, 1280 px on low-memory devices, 1100 px on phones).

For larger photos the normal preview is a smaller copy. Brush smoothing, outlines and canvas weave work at pixel scale, so they look finer in the full-size export. Accurate Preview shows the full-size result.

## Accurate Preview (v1.9.2)

Press **Accurate** in the bar under the photo (**HQ** on phones and tablets). It is off by default.

- The normal preview appears first. When editing pauses, the photo is rendered at full resolution in the background, with the same code as export, and scaled to the screen. A label over the photo shows the state.
- Works with every preset and editing tool. Any change cancels the running render and starts again.
- Large photos take longer: in our headless test machine about 2 s at 1.5 MP, 9 s at 12 MP and 17 s at 24 MP with Oil Painting. Preparing a large render pauses the page for under a second.
- Limits: 32 MP on computers, 16 MP on phones and small touch screens, 12 MP on devices with 2 GB of memory or less. Above that, or if a render fails, the normal preview stays. Export is never affected.
- It shows the export at its original size. A smaller export size renders the effect differently. Text and stickers are drawn at screen size.
- Runs on your device and works offline.

## HSL Color Mixer (v1.9)

Open **Adjust**, then the **HSL Mixer** tab. Pick Red, Orange, Yellow, Green, Aqua, Blue, Purple or Magenta, then move **Hue**, **Saturation** or **Luminance**.

- **Hue** turns the colour by up to 30° each way, keeping its brightness. **Saturation** goes from grey to as vivid as the colour can get without clipping. **Luminance** darkens or lightens while keeping hue and saturation.
- Neighbouring ranges ease into each other. Greys, black and white are not affected, and very pale colours respond partially.
- **Show before** compares without changing anything. Reset one slider, one colour or all of HSL. **Undo/redo** covers every change.
- Applied after presets, sliders and RGB curves, and before retouching. Preview, export, thumbnails and *Mine* looks use the same code. It runs on your device and works offline.
- Very bright colours have little room to get brighter without washing out, so positive luminance has a small effect on them.
- Opposite, extreme hue shifts on neighbouring ranges can fold colours together in smooth gradients.

## Skin Retouching (v1.8)

Open **Retouch**, choose **Skin**, and paint over the skin. The photo is split into a smooth layer (colour and tone) and a detail layer (texture), and each is adjusted separately.

| Control | What it does |
|---|---|
| **Tone smoothing** | Evens blotchy colour and tone in the smooth layer. |
| **Texture refinement** | Softens the finest detail. Texture preservation limits it. |
| **Blemish reduction** | Reduces small spots and marks. |
| **Texture preservation** | How much pore detail is kept. |
| **Strength** | Scales the whole effect. |
| **Size, Feather, Intensity** | The brush. With a pen, pressure can scale the intensity. |
| **Protect eyes, hair and background** | Limits the effect to skin-like colours and leaves high-contrast detail alone. |

- **Show before** compares without changing anything. **Erase** removes retouching where you paint, **Clear skin strokes** removes it all, and **Reset settings** restores the defaults. Each setting also has its own reset button.
- Non-destructive: only strokes and settings are stored, in original-photo positions, so they follow crop, rotate and resize. **Undo/redo** covers every change.
- Runs on your device before selections, gradients, Dodge & Burn and focus blur. Preview and export use the same code.
- Protection is based on colour and contrast, not face detection. Lips, or skin-coloured objects and hair, can be affected if painted over; use **Erase** there. Turn protection off for very unusual lighting or black-and-white photos.
- Strokes are not saved in *Mine* looks or between sessions.

## Portrait studio (v2.0)

**Collections.** 18 presets in three new categories, listed first in the preset library. They are recipes for the look engine (tone curve, split grade, light, gentle tone-only skin smoothing, texture), with strength, saved looks, HSL, Curves, Skin, Dodge and Burn and Accurate Preview working on top. The 145 earlier presets are unchanged.

| Collection | Presets |
|---|---|
| Fine-Art | Fine-Art Portrait, Painterly Portrait, Soft Fine-Art, Dramatic Fine-Art, Matte Fine-Art, Black-and-White Fine-Art |
| Boudoir | Soft Boudoir, Warm Boudoir, Cinematic Boudoir, Romantic Soft Focus, Moody Portrait, Elegant Studio Portrait |
| Skin | Natural Skin, Soft Skin Glow, Warm Skin Tone, Clean Editorial Skin, Subtle Beauty, Cinematic Skin |

**Subject selection** (shared by the next two panels) is classical and local, with no AI. *Quick select* guesses from the usual portrait framing; **Keep / Remove** strokes are hints that grow along colour and edges; **Add / Erase** paint exact corrections. *Selection* and *Cut-out* show the matte, and edge refinement offers snap-to-edges, shrink/grow, feather, softness and hole filling.

**Background Studio** (Backdrop): solid colour, gradient or your own picture; blur, brightness, contrast, saturation, opacity and spill control.

**Silhouette Creator** (Silhouette): Classic, Dramatic, Rim-lit, Sunset, High contrast and Artistic, with strength, darkness, intensity, rim light, and a choice of background.

Limits:
- Selection follows colour, so hair, fine detail and subjects that match the background need checking and correction. It is not equivalent to AI segmentation.
- The mask is worked out at up to 768 px on the long side. Very fine strands are not preserved, and thin spurs are deliberately removed.
- A chosen background picture lasts for the session. Saved looks keep background and silhouette styling, but not brush strokes or pictures.
- Not available for collages. Opening another photo clears the selection.

## Lighting Studio (v2.1)

Open **Lighting** in the side rail or bottom bar. Ten presets sit at the top;
each one only sets the sliders below, so it stays fully adjustable.

| Section | Controls |
|---|---|
| **Highlight Sheen** | Intensity, Threshold, Softness, Spread, Warmth, Tint, Roll-off, Protection |
| **Shadow Depth** | Intensity, Depth, Threshold, Softness, Warm / cool, Tint, Fall-off, Black point |
| **Directional Light** | Intensity, Direction (0 top, 90 right), Across, Down, Spread, Fall-off, Softness |

Presets: Soft Studio Light, Beauty Glow, Cinematic Sculpt, Golden Sheen, Cool
Editorial, Dramatic Portrait, Natural Dimension, High-Key Polish, Low-Key Depth,
Subtle Contour. There is also an overall Strength slider, an on/off switch, a
Before button and a reset for each section.

**How it works** (`js/lighting.js`, classical image processing only):

- Only luminance is shaped. Brightening moves a colour towards white and
  darkening scales it, so hue is kept.
- Tonal masks come from an edge-aware base (fast guided filter), so areas move
  together while fine texture stays and outlines do not glow.
- A soft shoulder keeps brightened pixels below pure white, and the black point
  setting holds back darkening near black.
- The smooth parts are computed on a grid of at most 512 px, so the preview and
  a full-size export match closely.
- It runs after the preset, adjustments, local retouching and any new
  background or silhouette, and before text and layers. It follows crop and
  rotation, undo/redo, saved looks, Accurate Preview and export.

**Limits.** The directional light is a smooth gradient in the picture plane. It
does not know the 3D shape of a face, so it cannot cast or remove real shadows.
Clipped highlights have no detail to bring back.

## Fabric, Atmosphere and Body Contouring (v2.3)

Three new studios join the side rail (and the mobile bottom bar). Each is an
independent, non-destructive stage in the one existing pipeline — preview,
Accurate Preview and export all run the same order:
retouch → Scene → **Contour → Lighting → Fabric → Atmosphere** → frame/layers.
Everything works offline with classical image processing; there is no AI and
no automatic detection of bodies, garments or objects.

### Fabric & Veil Studio

Open **Fabric**. Ten presets at the top (Soft Bridal Veil, Classic Tulle, Silk
Veil, Romantic Diffusion, Elegant Satin, Velvet Luxury, Fine Lace, Embroidery
Detail, Soft Fabric Depth, Editorial Textile) only set the sliders, which stay
adjustable. Sections: **Texture** (intensity, fine detail, micro-contrast,
softness, preservation, edge protection), **Sheen** (intensity, width,
softness, direction, warmth, roll-off, texture preservation), **Velvet**
(depth, softness, texture, colour richness), **Lace** (contrast, clarity,
softness, brightness) and **Fold** (contrast, depth, highlight emphasis,
softness) — plus the **Veil Studio** with Soft Veil (opacity, softness,
diffusion, brightness, warmth, spread, preservation), Bridal Veil Glow
(intensity, softness, brightness, warmth, highlight protection) and Veil
Fabric Detail (detail clarity/contrast/softness).

The effect can cover the whole photo, only the selected subject, only the
background, or a mask you paint with the Add/Erase brushes (with invert).
Work is done on a downscaled luminance grid with an edge-aware guided base,
so weave and stitching are enhanced without sharpening noise everywhere.

### Atmosphere Studio

Open **Atmosphere**. Ten presets (Dreamy Portrait, Romantic Soft Focus, Film
Halation, Warm Bloom, Cinematic Glow, Vintage Lens, Subtle Vignette, Dramatic
Vignette, Editorial Atmosphere, Ethereal Light), all adjustable recipes.
**Soft Focus** blurs a copy of the photo and blends it back mask-selectively
(strength, radius, diffusion, detail preservation, highlight/shadow softness,
opacity). **Halation** takes the bright areas above a threshold, blurs them
widely and adds a warm-tinted glow — the red-orange fringing of film around
bright edges, kept distinct from bloom by its threshold, spread and lower
opacity. **Bloom** is the same idea with a neutral tint and a choice of
screen / add / soft-light blending. **Vignette** darkens towards the edges
with strength, radius, feathering, roundness, shape and a movable centre
(x/y), plus inner brightening and outer darkness/tint. The whole studio can
also be scoped to subject, background or a painted mask.

### Body Contouring Studio

Open **Contour**. Brush over the photo to move pixels locally: **Push**
(drag direction), **Pull** (towards the start), **Expand** and **Contract**
(radial, around the brush path), and **Restore** to paint the original back.
Brush size, strength, softness and falloff shape the influence; the separate
Strength and Edge protection sliders scale and protect strong edges, and
**Protect background** keeps the warp inside the subject selection when one
exists. Strokes are sampled into a smooth displacement field (capped per
stroke) and resampled once per render, so transitions stay gradual with no
hard seams. Undo stroke, Clear all, Reset and a Before button are built in,
and every stroke is part of normal undo/redo history.

**Honest limits.** There is no automatic body detection: you choose the area
with the brush, and faces, hair and hands are protected the same way as
anything else — by not brushing there, or by painting them back with Restore.
Contour strokes are photo-specific geometry, so (like crop) they are *not*
stored in saved looks; fabric and atmosphere parameter recipes are. Large
warps can still stretch texture if pushed hard — use several gentle strokes.

## Android app (v2.4)

Tap **Install** in the top bar for the install dialog: a one-tap
**Install on this phone** PWA button when the browser supports it, and a
**Download Android APK** button pointing at the signed release APK on
GitHub Releases (with version, size, compatibility and Huawei/EMUI
install steps). The APK is the same editor packaged with Capacitor: full
editor offline, no Google Play Services, no account, no uploads, and no
permissions requested. On 4 GB RAM phones previews and very-large-photo
working copies are capped automatically with a warning, so big photos do
not exhaust memory. The Android project lives in `android/`, builds are
reproducible via `.github/workflows/android.yml`, and
`README_ANDROID.md` covers installation, updating, signing and building
from source.

## Screen sizes

| Screen | Layout |
|---|---|
| Phones, portrait (320–599 px) | Photo, one row of zoom/compare buttons, panel sheet, two-row tool bar |
| Tablets, portrait (600–1024 px) | Same stack with a two-row tool bar (one row from 860 px); sliders in two columns |
| Landscape, 560–1024 px | Tool bar and panel on the left, photo on the right |
| Desktop (1025 px and wider) | Unchanged three-column editor |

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
js/enhance.js       Histogram analysis and enhancement (DOM-free)
js/resize.js        Size presets, fit layout and resampling (DOM-free)
js/curves.js        RGB curve model and lookup tables (DOM-free)
js/curves-ui.js     Curve editor: graph, channels, pointer and keyboard editing
js/dodgeburn.js     Dodge & Burn strokes and tone curves (DOM-free)
js/skin.js          Skin retouching: frequency separation and skin protection (DOM-free)
js/hsl.js           HSL colour mixer model (DOM-free)
js/hsl-ui.js        HSL mixer controls in the Adjust panel
js/lighting.js      Lighting Studio: highlight sheen, shadow depth, directional light (DOM-free)
js/lighting-ui.js   Lighting Studio panel
js/fabric.js        Fabric & Veil Studio engine: texture, sheen, velvet, lace, fold, veil (DOM-free)
js/fabric-ui.js     Fabric & Veil panel with subject/background/painted scoping
js/atmosphere.js    Atmosphere Studio engine: soft focus, halation, bloom, vignette (DOM-free)
js/atmosphere-ui.js Atmosphere panel with per-effect switches and scoping
js/contour.js       Body Contouring engine: smooth brush displacement fields (DOM-free)
js/contour-ui.js    Contour brush panel (push/pull/expand/contract/restore)
js/pipeline.js      Full-resolution pipeline shared by export and Accurate Preview
js/accurate.js      Accurate Preview controller (and accurate-worker.js)
js/retouch.js       Heal, clone, masks, gradients, local adjustments, focus blur (DOM-free)
js/retouch-ui.js    Retouch tools: pointer handling, overlay, handles, panel
js/creative.js      Text, stickers, frames, collage: geometry and canvas drawing
js/creative-ui.js   Creative Studio panel, selection handles, layer list
js/studio.js        Enhance / Resize / Export panel controllers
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

## Privacy & offline guarantee (Phase 9 audit)

**Your photos, edits, presets and settings never leave your device.**
This was audited across the whole codebase (Phase 9): there is no
`fetch`, XHR, WebSocket, beacon, analytics or telemetry anywhere in the
app code, no external fonts/scripts/images, and no cookies or accounts.
During editing Prism makes **no network requests at all** — verified with
browser network inspection through import, editing, undo, export and
offline use. The only network traffic ever is *app delivery*: loading
this website (or updating the PWA) downloads Prism's own files, which
never includes your photos or settings.

Where things live, in plain language:

- **Photos and edits** — only in memory while a tab/app session is open.
  Nothing is uploaded or stored remotely. **Export** writes a new file to
  your device (Downloads, or the share sheet *you* choose); your original
  file is never overwritten.
- **Saved looks (My Presets)** — the browser/app's `localStorage` on this
  device only (one key, `prism.customPresets.v1`).
- **App cache** — the service worker caches only the editor's own files
  (HTML/CSS/JS/icons) so Prism works offline. It never contains photos.
  Cache updates replace app files only; they never touch your looks,
  preferences or exported files.
- **Autosaves/recovery** — there are none, and nothing is synced: edits
  live in the session until you export or save a look. Closing the tab
  discards unsaved edits; your original photo is untouched.
- **Android APK** — same architecture: everything in the app's private
  storage, fully offline, and the APK requests **no user permissions**
  (no INTERNET; CI fails the build if the merged manifest requests any).

Use **Privacy & local data** (in Help, or the Install dialog) to see what
is stored on this device and to clear the app cache, delete saved looks,
or delete all Prism data — with confirmations, and without touching
browser data or files unrelated to Prism. Works from `file://` too
(storage-supported features degrade gracefully).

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

`tests/lighting.test.js` (part of `npm test`) covers the v2.1 Lighting Studio masks, controls, presets, bounds and non-destructiveness.

`tests/fabric.test.js`, `tests/atmosphere.test.js` and `tests/contour.test.js` (part of `npm test`) cover the v2.3 studios: presets, parameter bounds, mask scoping, vignette/halation/bloom behaviour, displacement falloff, restore strokes and non-destructiveness.

`tests/portrait.test.js` (part of `npm test`) covers the v2.0 collections, selection, backgrounds and silhouettes.

```bash
npm test            # also tests/studio.test.js (enhancement and resizing)
                    # plus tests/retouch.test.js and tests/creative.test.js
                    # and tests/curves.test.js (RGB curves);
                    # and tests/dodgeburn.test.js (Dodge & Burn)
                    # and tests/skin.test.js (Skin Retouching)
                    # and tests/hsl.test.js (HSL Color Mixer) and tests/consistency.test.js
                    # (preview and export render alike) and tests/accurate.test.js;
                    # engine checks: every one of the 145 presets
                    # transforms pixels distinctly, mono really is
                    # greyscale, posterize quantises, adjustments are
                    # monotonic, strength 0% = original, palette/crosshatch/
                    # blotch/light-leak/charcoal fx behave, the render
                    # worker answers correctly, SW audit (v14 cache,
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
