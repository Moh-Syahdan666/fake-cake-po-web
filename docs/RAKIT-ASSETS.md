> Update 2026-11-29: the original fallback described below is superseded for playback. `scripts/prepare-cake-motion.py` now extracts all 12 supplied videos into transparent WebP sprite strips (320px, approximately 15fps), with one fixed registration transform per clip. The complete original footage is used, including flowing glaze and falling topping; cake stills are not subtracted into false additive layers. Each clip plays once on selection, can be restarted, cancels on a new choice and falls back to the final still on load failure or reduced motion. Motion assets are loaded on demand. The manifest is in `public/rakit/motion` and `src/lib/cake-motion.json`. Original media is unchanged. Video artwork still differs slightly from the supplied final stills.
>
> Placement correction: the processed stills had tighter alpha bounds than the original Figma image. The art wrapper restores the original padding with scale .872 and vertical adjustment -.6%, preserving the original Figma cake rectangle and the baked-in serving plate. Browser checks compare visible alpha bounds to the Figma target (width approximately .555 and bottom .733 of the stage), rather than checking only the image-element rectangle.
>
> Verification: 5 focused browser tests passed, covering original footage playback/restart, glaze/topping selection, reduced motion, Couple selection, swipes, stock rejection and checkout. Evidence: `aligned-cake-360.png`, `original-glaze-pour-360.png`, `original-topping-drop-360.png`.

# Rakit Cake asset processing

## Decision and integration contract

Processed existing artwork only; no generated replacement art. Use **complete transparent cake stills + CSS motion**, the explicit README Task A.8 fallback. Video subtraction layers are not exported because framing, silhouettes and pixels fail to register sufficiently. Even independently fitting each endpoint to its own foreground does not establish pixel registration. Subtracting these images would include cake-body changes, not just glaze/topping.

Public contract: `/rakit/manifest.json` (schema version 1), `assets` keyed by source stem, e.g. `assets.cake_dark_oreo.src`; each entry has `src,width,height,frameWidth,frameHeight,offset,fps,frameCount,bytes,transparent,kind,layers,source,bbox`. Cake files are 512×512; icons are 128×128. All offsets `[0,0]`, fps `0`, frame count `1`. `animations` maps each original animation stem to `mode: css-still`, start/end asset keys and the final `static` URL. No `_static` duplicate is necessary: `static` points to the canonical combination still. **Do not stack cake files as layers.** Load combinations on demand (current/next selection); the manifest does not itself implement lazy loading or CSS motion. Parent implements the wipe/drop/crossfade and reduced-motion behavior.

## Inventory and image processing

Found 13 cake stills, 8 icons and 12 MP4 videos. Missing requested source assets: none. Package/question-mark icons were not supplied and remain app placeholders.

Cake sources: plain JPG 2000×2000, other PNGs 1264×1264. **Icons are actually 1264×1264 with existing alpha**, rather than the README’s white-background 512×512 description. Preserve their alpha. `ico_frame` has an opaque green center, rather than an empty ring; original decoration is retained.

White removal uses border-connected near-white (`min RGB ≥242`, channel spread ≤13), preserving enclosed cream highlights; a 0.65-source-pixel feather and a 4-source-pixel edge band with nearest-interior-color white-unmatting precede Lanczos reduction. Existing alpha is preserved. All cakes are first mapped to 1264×1264, then the same union-based square crop `[75, 66, 1188, 1179]` is applied. No individual cake rescale/warp is hidden. Source cake bbox-center spread after canvas normalization: x=1.00px, y=9.50px. Some original geometry differences therefore remain.

All icons use the same 128×128 output canvas and centering rule: frame max extent 116px; content max extent 76px, leaving room inside the decorated frame. A common source crop is unsuitable for the different source silhouettes; content is fitted into this common target box. Cake output quality 88, WebP method 6. Every original is untouched; SHA-256 hashes are in `measurements.json`.

## Image sizes and palette measurements

Palette values are the README’s locked swatches. Metric: Euclidean sRGB distance to nearest relevant swatch over opaque pixels at export resolution before WebP encoding, **not perceptual ΔE**. Conservative normalization pulls pixels halfway toward a matching swatch only if their initial distance is ≤48. The report records before/after means, p95, percentage outside threshold and corrected pixel counts in `measurements.json`. Shading, highlights and outliers remain; this is not a claim of exact palette compliance. Almond uses the union of supplied almond swatches to preserve existing shading; exact per-glaze almond recoloring remains limited by inseparable full-composition pixels. The green frame has no locked swatch. Icons contain gradients/decorative details beyond the locked palette.

| Asset | Input px | Input bytes | Output px | Output bytes | Mean swatch distance before → after |
|---|---:|---:|---:|---:|---:|
| cake_plain | 2000×2000 | 60,914 | 512×512 | 17,570 | 5.18 → 2.67 |
| cake_dark | 1264×1264 | 979,739 | 512×512 | 19,134 | 12.21 → 6.26 |
| cake_dark_almond | 1264×1264 | 986,692 | 512×512 | 22,216 | 13.22 → 6.6 |
| cake_dark_scrumble_redvelvet | 1264×1264 | 1,016,537 | 512×512 | 23,234 | 13.82 → 6.98 |
| cake_dark_scrumble_greentea | 1264×1264 | 1,006,015 | 512×512 | 23,972 | 14.92 → 7.59 |
| cake_dark_oreo | 1264×1264 | 1,360,333 | 512×512 | 23,058 | 11.35 → 5.99 |
| cake_dark_keju | 1264×1264 | 1,024,765 | 512×512 | 26,534 | 13.37 → 6.91 |
| cake_tiramisu | 1264×1264 | 1,205,597 | 512×512 | 19,806 | 10.65 → 5.25 |
| cake_tiramisu_almond | 1264×1264 | 1,048,841 | 512×512 | 21,578 | 12.61 → 6.28 |
| cake_tiramisu_scrumble_redvelvet | 1264×1264 | 1,054,520 | 512×512 | 23,788 | 13.14 → 6.67 |
| cake_tiramisu_scrumble_greentea | 1264×1264 | 1,016,903 | 512×512 | 23,918 | 14.36 → 7.32 |
| cake_tiramisu_oreo | 1264×1264 | 1,008,446 | 512×512 | 24,668 | 14.0 → 7.6 |
| cake_tiramisu_keju | 1264×1264 | 1,038,644 | 512×512 | 23,118 | 13.66 → 6.85 |
| ico_frame | 1264×1264 | 1,067,267 | 128×128 | 4,806 | not specified |
| ico_glaze_dark | 1264×1264 | 550,692 | 128×128 | 2,414 | 20.27 → 10.83 |
| ico_glaze_tiramisu | 1264×1264 | 538,887 | 128×128 | 2,786 | 17.51 → 8.78 |
| ico_topping_almond | 1264×1264 | 646,506 | 128×128 | 2,864 | 30.55 → 17.13 |
| ico_topping_scrumble_redvelvet | 1264×1264 | 994,474 | 128×128 | 3,444 | 29.85 → 17.04 |
| ico_topping_scrumble_greentea | 1264×1264 | 721,105 | 128×128 | 3,408 | 29.53 → 15.34 |
| ico_topping_oreo | 1264×1264 | 692,217 | 128×128 | 3,352 | 21.57 → 14.7 |
| ico_topping_keju | 1264×1264 | 739,899 | 128×128 | 3,362 | 21.88 → 11.85 |

Still/icon inputs total **18,758,993 bytes**; delivered WebP files total **319,030 bytes**, reduction **98.3%**. Largest cake: 26,534 bytes; largest icon: 4,806 bytes. QA sheets and machine measurements are review-only and must not be preloaded by the app. No source MP4 is shipped.

## Video endpoints and registration

Every video is decoded in full with ffmpeg, aspect-preserving 512px fit and white square padding. Stills are also fitted to a 512px square. First/last endpoints are compared against their README-designated stills with **no registration**. Foreground is union of pixels having any RGB channel <235. Table reports mean absolute RGB difference 0–255 over that union; a second comparison independently fits each silhouette to a 448px box to distinguish framing from artwork mismatch. Both comparisons are diagnostics, not proof of extractable layers. Complete metrics include whole-canvas MAE, changed-pixel percentage (>20), silhouette IoU, centroid shifts, first-vs-last differences and adjacent-frame MAE in `measurements.json`. No endpoint color correction is applied before these source measurements.

| Video | Source px | FPS | Seconds | Decoded frames | Input bytes | Foreground MAE first / last | Independently fitted MAE first / last | Raw centroid shift first / last, px512 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| glaze_dark_pour | 1920×1080 | 30/1 | 2.566667 | 77 | 572,723 | 63.1 / 86.99 | 66.17 / 92.43 | 3.19 / 2.6 |
| glaze_tiramisu_pour | 1920×1080 | 30/1 | 2.233333 | 67 | 340,250 | 63.11 / 55.7 | 66.36 / 59.81 | 1.57 / 1.15 |
| topping_almond_drop | 1920×1080 | 30/1 | 2.233333 | 67 | 392,876 | 86.84 / 83.28 | 92.04 / 83.84 | 2.82 / 2.55 |
| topping_scrumble_redvelvet_drop | 1920×1080 | 30/1 | 2.233333 | 67 | 421,067 | 65.43 / 65.67 | 73.66 / 75.27 | 12.54 / 12.57 |
| topping_scrumble_greentea_drop | 1920×1080 | 30/1 | 2.233333 | 67 | 435,233 | 69.66 / 69.56 | 79.15 / 79.37 | 2.85 / 2.93 |
| topping_oreo_drop | 1920×1080 | 30/1 | 2.233333 | 67 | 394,606 | 87.15 / 88.19 | 95.95 / 92.92 | 2.44 / 2.45 |
| topping_keju_drop | 1920×1080 | 30/1 | 2.233333 | 67 | 458,769 | 87.08 / 83.26 | 92.63 / 87.84 | 1.67 / 1.35 |
| topping_almond_drop_tiramisu | 1920×1080 | 30/1 | 2.233333 | 67 | 435,129 | 48.85 / 49.68 | 55.56 / 56.76 | 0.84 / 0.79 |
| topping_scrumble_redvelvet_drop_tiramisu | 1920×1080 | 30/1 | 2.233333 | 67 | 249,764 | 55.88 / 62.27 | 59.84 / 66.04 | 3.35 / 3.46 |
| topping_scrumble_greentea_drop_tiramisu | 1920×1080 | 30/1 | 2.233333 | 67 | 479,656 | 55.48 / 59.0 | 59.58 / 62.83 | 2.47 / 2.54 |
| topping_oreo_drop_tiramisu | 1920×1080 | 30/1 | 2.233333 | 67 | 342,471 | 55.63 / 62.86 | 59.71 / 66.71 | 2.88 / 2.67 |
| topping_keju_drop_tiramisu | 1920×1080 | 30/1 | 2.233333 | 67 | 423,734 | 54.96 / 57.53 | 59.12 / 61.81 | 1.59 / 1.47 |

Videos and stills differ in aspect ratio (see table). A few matching colors or foreground centers do not imply matching local features. The endpoint errors and visible geometry changes make subtraction unsafe. We therefore deliberately skip animation frame exports, layer recomposition tests and claims of additive-layer fidelity. A full-composition final still displays the supplied final artwork directly, subject only to documented background/color/size processing.

## Video endpoint palette deviations

Measured on original final video frames after background removal at 512px, before any color correction. These values describe source deviations; no video pixels are shipped or normalized. Metric is the same nearest relevant-swatch sRGB distance used above.

| Video | Mean nearest-swatch distance | P95 | Outside distance 48 |
|---|---:|---:|---:|
| glaze_dark_pour | 25.58 | 37.82 | 1.25% |
| glaze_tiramisu_pour | 22.58 | 39.31 | 1.49% |
| topping_almond_drop | 22.55 | 35.47 | 0.94% |
| topping_scrumble_redvelvet_drop | 25.71 | 38.38 | 0.55% |
| topping_scrumble_greentea_drop | 25.59 | 38.17 | 1.01% |
| topping_oreo_drop | 25.34 | 37.23 | 1.01% |
| topping_keju_drop | 24.91 | 38.64 | 2.24% |
| topping_almond_drop_tiramisu | 20.66 | 38.29 | 0.0% |
| topping_scrumble_redvelvet_drop_tiramisu | 24.0 | 41.3 | 3.62% |
| topping_scrumble_greentea_drop_tiramisu | 24.72 | 40.84 | 3.29% |
| topping_oreo_drop_tiramisu | 23.85 | 40.76 | 3.13% |
| topping_keju_drop_tiramisu | 23.46 | 38.51 | 1.44% |

## Motion without moving the cake

Glaze: keep the previous full still fixed, then reveal the next full still above it with a downward clip-path wipe. Do not translate either cake. Topping: keep the glaze-only still fixed, animate the corresponding transparent ico_topping image above the cake with a short drop/bounce, then crossfade to the final combination still. The icon is a decorative cue, not a registered extracted topping layer. For reduced motion, select the final still immediately.

## Review artifacts, checks and limitations

- `cake-contact-sheet.jpg`: all processed complete cakes on a cream background.
- `video-endpoints.jpg`: all first/last video frames for registration review.
- `icon-composites-40px.png`: frame plus each content icon, approximately 40px total display extent, for fit/readability review.
- `qa-360px.png`: actual 360px-wide canvas with 240px cakes on cream, green and dark backgrounds to reveal edge contamination. This is asset visual QA; live browser/CSS acceptance belongs to the parent.
- `measurements.json`: exact source geometry, SHA-256, every palette metric and video comparison.

No missing cake/topping assets require recreation for still fallback. For true subtraction-layer video animation the owner must provide registered renders: identical camera, canvas/aspect ratio, fixed base geometry, exact still endpoints and independently exported alpha glaze/topping layers. Re-rendering these sources is **optional for fallback**, necessary for faithful additive layers. An empty-center frame and exact palette variants would also require separate art approval/source correction. No original art was regenerated. No application, database, backend, hosted service or deployment was changed by this script.

## Reproduce

From the app artifact folder: `python scripts/prepare-rakit-assets.py --source "C:/Users/HP/Desktop/fake-cake-handoff/fake-cake-rakit/assets"`. Requires Pillow, numpy, scipy, ffmpeg and ffprobe. Outputs are confined to `public/rakit/` and this document. Run again from the same originals for deterministic measurements and encodings within the same library versions.
