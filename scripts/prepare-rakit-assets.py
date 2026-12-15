"""Process existing Rakit art only. Requires Pillow, numpy, scipy and ffmpeg/ffprobe.

Run: python scripts/prepare-rakit-assets.py [--source PATH]
Original inputs are read-only; outputs are restricted to public/rakit and docs/RAKIT-ASSETS.md.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'rakit'
TOPPINGS = ['almond', 'scrumble_redvelvet', 'scrumble_greentea', 'oreo', 'keju']
CAKES = ['cake_plain'] + [f'cake_{g}{t}' for g in ['dark', 'tiramisu'] for t in [''] + ['_' + t for t in TOPPINGS]]
ICONS = ['ico_frame', 'ico_glaze_dark', 'ico_glaze_tiramisu'] + ['ico_topping_' + t for t in TOPPINGS]
PALETTE = {
    'cake': ['#FFAA57', '#F78E25', '#FFD88D', '#FFE4B5', '#FFBB4C'],
    'dark': ['#6B4331', '#8A5A44', '#4E2F22'],
    'tiramisu': ['#E3C7A6', '#F0DCC3', '#C9A27B'],
    'almond': ['#E8C79A', '#C9A06A', '#A97B45'],
    'scrumble_redvelvet': ['#C23B52', '#8F2236'],
    'scrumble_greentea': ['#8FC57A', '#5E9A4B'],
    'oreo': ['#2E2430', '#F4EFE6'],
    'keju': ['#F7D45C', '#E5B93A'],
}


def run(*args):
    return subprocess.run(args, check=True, capture_output=True).stdout


def hexrgb(s):
    return [int(s[i:i + 2], 16) for i in (1, 3, 5)]


def white_cutout(im):
    """Remove border-connected near-white only, preserving interior cream highlights."""
    rgba = np.array(im.convert('RGBA'))
    rgb = rgba[:, :, :3].astype(float)
    if rgba[:, :, 3].min() < 250:
        return Image.fromarray(rgba)  # source icons have genuine alpha, not black backgrounds
    nearwhite = (rgb.min(axis=2) >= 242) & (np.ptp(rgb, axis=2) <= 13)
    seed = np.zeros(nearwhite.shape, bool)
    seed[[0, -1], :] = nearwhite[[0, -1], :]
    seed[:, [0, -1]] = nearwhite[:, [0, -1]]
    bg = ndimage.binary_propagation(seed, mask=nearwhite)
    fg = ~bg
    # Slight inward feather: one source pixel, then high-quality downsampling.
    alpha = np.array(Image.fromarray((fg * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.65))) / 255.
    alpha[bg] = 0
    # Reconstruct edge alpha from nearest interior color to remove the baked white matte.
    # A narrow 4-source-pixel band avoids recoloring interior cream highlights.
    distance = ndimage.distance_transform_edt(fg)
    interior = distance > 4
    _, indices = ndimage.distance_transform_edt(~interior, return_indices=True)
    edge = fg & ~interior
    reference = rgb[indices[0], indices[1]]
    denominator = 255 - reference
    ratios = (255 - rgb) / np.maximum(denominator, 16)
    ratios[denominator < 16] = np.nan
    # Median resists channel noise; alpha from the most informative channel is a fallback.
    sorted_ratios = np.sort(np.nan_to_num(ratios, nan=1), axis=2)
    inferred = np.clip(sorted_ratios[:, :, 1], 0, 1)
    alpha[edge] = np.minimum(alpha[edge], inferred[edge])
    rgb[edge] = reference[edge]
    rgba[:, :, :3] = rgb.astype('uint8')
    rgba[:, :, 3] = np.round(alpha * 255).astype('uint8')
    rgba[rgba[:, :, 3] == 0, :3] = 0
    return Image.fromarray(rgba)


def bbox(im):
    return Image.fromarray((np.array(im)[:, :, 3] > 32).astype('uint8') * 255).getbbox()


def palette_for(name):
    keys = [] if name.startswith('ico_') else ['cake']
    keys += [key for key in PALETTE if key != 'cake' and key in name]
    return np.array([hexrgb(c) for key in keys for c in PALETTE[key]], dtype=float)


def normalize_palette(im, name):
    """Conservative local correction; retain original shading and outlier colors."""
    a = np.array(im).copy()
    pal = palette_for(name)
    mask = a[:, :, 3] > 200
    if not len(pal) or not mask.any():
        return im, {'correctedPixels': 0, 'note': 'Frame green has no locked palette.'}
    pixels = a[:, :, :3][mask].astype(float)
    distances = np.linalg.norm(pixels[:, None] - pal[None], axis=2)
    nearest = distances.argmin(axis=1)
    delta = distances.min(axis=1)
    # Only pixels close enough to intended colors are corrected, never flatten the art.
    eligible = delta <= 48
    corrected = pixels.copy()
    corrected[eligible] = pixels[eligible] * .5 + pal[nearest[eligible]] * .5
    a[:, :, :3][mask] = np.round(corrected).astype('uint8')
    after = np.linalg.norm(np.round(corrected)[:, None] - pal[None], axis=2).min(axis=1)
    return Image.fromarray(a), {
        'metric': 'Euclidean sRGB distance to nearest relevant locked swatch, opaque pixels',
        'meanBefore': round(float(delta.mean()), 2), 'meanAfter': round(float(after.mean()), 2),
        'p95Before': round(float(np.percentile(delta, 95)), 2),
        'p95After': round(float(np.percentile(after, 95)), 2),
        'correctedPixels': int(eligible.sum()), 'opaquePixels': len(pixels),
        'outside48BeforePercent': round(float((~eligible).mean() * 100), 2),
    }


def centered(im, size, max_content):
    cropped = im.crop(bbox(im))
    cropped.thumbnail((max_content, max_content), Image.Resampling.LANCZOS)
    target = Image.new('RGBA', (size, size))
    target.alpha_composite(cropped, ((size - cropped.width) // 2, (size - cropped.height) // 2))
    return target


def mask_info(im):
    b = bbox(im)
    return {'bbox': list(b), 'center': [round((b[0] + b[2]) / 2, 2), round((b[1] + b[3]) / 2, 2)]}


def compare(first, second):
    """Compare common-canvas white composites and foreground silhouette, no fitted warp."""
    a, b = np.array(first.convert('RGB')).astype(float), np.array(second.convert('RGB')).astype(float)
    ma, mb = a.min(axis=2) < 235, b.min(axis=2) < 235
    union = ma | mb
    delta = np.abs(a - b)
    def center(mask):
        yy, xx = np.where(mask)
        return np.array([xx.mean(), yy.mean()]) if len(xx) else np.array([0., 0.])
    return {
        'maeRgb255': round(float(delta.mean()), 2),
        'foregroundMaeRgb255': round(float(delta[union].mean()), 2),
        'foregroundChangedOver20Percent': round(float((delta.max(axis=2)[union] > 20).mean() * 100), 2),
        'silhouetteIoU': round(float((ma & mb).sum() / max(1, union.sum())), 4),
        'centroidShiftPx512': round(float(np.linalg.norm(center(ma) - center(mb))), 2),
    }


def white_square(im):
    return ImageOps.pad(im.convert('RGB'), (512, 512), Image.Resampling.LANCZOS, color='white')


def sheet(images, filename, cell=(200, 225), cols=5, background='#f6e9da'):
    canvas = Image.new('RGB', (cols * cell[0], ((len(images) + cols - 1) // cols) * cell[1]), background)
    d = ImageDraw.Draw(canvas)
    for i, (name, im) in enumerate(images):
        thumb = ImageOps.contain(im, (cell[0] - 10, cell[1] - 35))
        x, y = (i % cols) * cell[0], (i // cols) * cell[1]
        if thumb.mode == 'RGBA':
            canvas.paste(thumb, (x + (cell[0] - thumb.width) // 2, y), thumb)
        else:
            canvas.paste(thumb, (x + (cell[0] - thumb.width) // 2, y))
        label = name.replace('ico_topping_', '').replace('ico_glaze_', '').replace('scrumble_', '')
        d.text((x + 4, y + cell[1] - 29), label, fill='#493324')
    canvas.save(OUT / filename, quality=88)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=Path.home() / 'Desktop/fake-cake-handoff/fake-cake-rakit/assets')
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    files = {p.stem: p for p in args.source.iterdir() if p.suffix.lower() in ['.jpg', '.png', '.mp4']}
    source_hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files.values()}
    missing = [name for name in CAKES + ICONS if name not in files]
    cuts, inputs, measurements = {}, {}, {}
    for name in CAKES + ICONS:
        if name not in files:
            continue
        p = files[name]
        with Image.open(p) as im:
            inputs[name] = {'filename': p.name, 'width': im.width, 'height': im.height,
                            'bytes': p.stat().st_size, 'mode': im.mode,
                            'sourceHadAlpha': im.mode == 'RGBA' and im.getextrema()[3][0] < 255}
            cut = white_cutout(im)
            if name in CAKES:
                cut = cut.resize((1264, 1264), Image.Resampling.LANCZOS)
            cuts[name] = cut
            measurements[name] = mask_info(cut)
    # One union crop and one affine mapping for ALL cakes. No per-cake scaling/warping.
    boxes = [bbox(cuts[n]) for n in CAKES if n in cuts]
    union = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
    side = max(union[2] - union[0], union[3] - union[1]) + 100
    cx, cy = (union[0] + union[2]) / 2, (union[1] + union[3]) / 2
    common_crop = (round(cx - side / 2), round(cy - side / 2), round(cx + side / 2), round(cy + side / 2))
    assets, output_images, palettes = {}, {}, {}
    for name, cut in cuts.items():
        sized = cut.crop(common_crop).resize((512, 512), Image.Resampling.LANCZOS) if name in CAKES else centered(cut, 128, 116 if name == 'ico_frame' else 76)
        output, palettes[name] = normalize_palette(sized, name)
        path = OUT / (name + '.webp')
        temporary = path.with_suffix('.webp.tmp')
        output.save(temporary, 'WEBP', quality=88, method=6, exact=True)
        temporary.replace(path)
        output_images[name] = Image.open(path).convert('RGBA')
        assets[name] = {'src': '/rakit/' + path.name, 'width': output.width, 'height': output.height,
                        'frameWidth': output.width, 'frameHeight': output.height, 'offset': [0, 0],
                        'fps': 0, 'frameCount': 1, 'bytes': path.stat().st_size, 'transparent': True,
                        'kind': 'cake' if name in CAKES else 'icon', 'layers': False,
                        'source': files[name].name, 'bbox': list(bbox(output))}
    print('Prepared stills and icons', flush=True)
    videos = {}
    endpoints = []
    video_names = ['glaze_dark_pour', 'glaze_tiramisu_pour'] + ['topping_' + t + '_drop' + suffix for suffix in ['', '_tiramisu'] for t in TOPPINGS]
    for name in video_names:
        if name not in files:
            missing.append(name)
            continue
        p = files[name]
        probe = json.loads(run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,nb_frames,duration', '-of', 'json', str(p)))['streams'][0]
        # Decode every frame at 512 wide, preserve aspect, pad square for literal endpoint comparison.
        raw = run('ffmpeg', '-v', 'error', '-i', str(p), '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:white', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
        frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 512, 512, 3)
        first, last = Image.fromarray(frames[0]), Image.fromarray(frames[-1])
        if name.startswith('glaze_'):
            start = 'cake_plain'
            end = 'cake_' + ('tiramisu' if 'tiramisu' in name else 'dark')
        else:
            topping = name.removeprefix('topping_').split('_drop')[0]
            start = 'cake_tiramisu' if name.endswith('_tiramisu') else 'cake_dark'
            end = start + '_' + topping
        with Image.open(files[start]) as a, Image.open(files[end]) as b:
            start_compare, end_compare = compare(first, white_square(a)), compare(last, white_square(b))
        # Also compare after independent foreground-fit, to separate aspect framing from actual artwork drift.
        def fitted(im):
            c = centered(white_cutout(im), 512, 448)
            w = Image.new('RGB', (512, 512), 'white')
            w.paste(c, (0, 0), c)
            return w
        with Image.open(files[start]) as a, Image.open(files[end]) as b:
            fit_start, fit_end = compare(fitted(first), fitted(a)), compare(fitted(last), fitted(b))
        # Frame-to-frame changed area is diagnostic; full geometry registration is not assumed.
        temporal = np.abs(frames[1:].astype(np.int16) - frames[:-1].astype(np.int16)).mean(axis=(1, 2, 3))
        _, endpoint_palette = normalize_palette(white_cutout(last), end)
        videos[name] = {'source': p.name, **probe, 'bytes': p.stat().st_size,
                         'decodedFrames': len(frames), 'startAsset': start, 'endAsset': end,
                         'firstVsStill': start_compare, 'lastVsStill': end_compare,
                         'foregroundFitFirstVsStill': fit_start, 'foregroundFitLastVsStill': fit_end,
                         'firstVsLast': compare(first, last),
                         'lastEndpointPalette': {'meanDistanceBefore': endpoint_palette.get('meanBefore'), 'p95DistanceBefore': endpoint_palette.get('p95Before'), 'outside48Percent': endpoint_palette.get('outside48BeforePercent'), 'normalized': False},
                         'adjacentFrameMaeMean': round(float(temporal.mean()), 2),
                         'adjacentFrameMaeMax': round(float(temporal.max()), 2)}
        endpoints.extend([(name + ' FIRST', first), (name + ' LAST', last)])
        print(name, 'fit MAE', fit_start['foregroundMaeRgb255'], fit_end['foregroundMaeRgb255'], flush=True)
    # Full-combination stills are the explicit safe fallback: no misleading subtraction layers.
    animations = {}
    for name, video in videos.items():
        animations[name] = {'mode': 'css-still', 'src': assets[video['endAsset']]['src'],
                            'startAsset': video['startAsset'], 'endAsset': video['endAsset'],
                            'frameWidth': 512, 'frameHeight': 512, 'offset': [0, 0],
                            'fps': 0, 'frameCount': 1, 'layers': False,
                            'suggestedEffect': 'wipe-down' if name.startswith('glaze') else 'drop-bounce',
                            'static': assets[video['endAsset']]['src']}
    manifest = {'version': 1, 'basePath': '/rakit/', 'format': 'webp', 'mode': 'css-still',
                'layerExtraction': False, 'cakeCanvas': [512, 512], 'iconCanvas': [128, 128],
                'canvas': {'width': 512, 'height': 512},
                'normalization': {'referenceSourceCanvas': [1264, 1264], 'sharedCrop': list(common_crop),
                                  'colorPolicy': '50% pull toward nearest relevant swatch only within sRGB distance 48; preserve shading/outliers'},
                'assets': assets, 'animations': animations,
                'loading': {'strategy': 'lazy', 'preload': ['cake_plain'], 'combinations': 'Load only current/next cake selections; do not eagerly preload all combinations.'},
                'notes': ['All cake assets are COMPLETE compositions, not additive glaze/topping layers.',
                          'Use still images and CSS transitions; no video shipped.',
                          'prefers-reduced-motion must display the final still without animation.',
                          'Icon frame is filled green in the source; content is centered inside it.'],
                'missing': missing}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    report_data = {'sourceSha256': source_hashes, 'sourceImages': inputs, 'sourceGeometry1264': measurements,
                   'palette': palettes, 'videos': videos, 'missing': missing, 'sharedCrop': list(common_crop),
                   'outputBytes': {n: a['bytes'] for n, a in assets.items()}}
    (OUT / 'measurements.json').write_text(json.dumps(report_data, indent=2) + '\n', encoding='utf-8')
    sheet([(n, im) for n, im in output_images.items() if n in CAKES], 'cake-contact-sheet.jpg')
    sheet(endpoints, 'video-endpoints.jpg', (256, 285), 4)
    icon_composites = []
    for n in ICONS:
        if n == 'ico_frame' or n not in output_images:
            continue
        c = output_images['ico_frame'].copy()
        c.alpha_composite(output_images[n])
        icon_composites.append((n, c))
    sheet(icon_composites, 'icon-composites-40px.png', (90, 80), 4)
    # Actual 360px-wide QA canvas and several backgrounds expose fringes/alpha mistakes.
    qa = Image.new('RGB', (360, 720), '#efe0cd')
    for i, (n, bg) in enumerate([('cake_plain', '#efe0cd'), ('cake_dark_oreo', '#415b39'), ('cake_tiramisu_almond', '#392c29')]):
        tile = Image.new('RGBA', (360, 240), bg)
        im = output_images[n].resize((240, 240), Image.Resampling.LANCZOS)
        tile.alpha_composite(im, (60, 0))
        qa.paste(tile.convert('RGB'), (0, i * 240))
    qa.save(OUT / 'qa-360px.png')
    rows = []
    for name in CAKES + ICONS:
        if name not in assets:
            continue
        s, a, pal = inputs[name], assets[name], palettes[name]
        pd = f"{pal['meanBefore']} → {pal['meanAfter']}" if 'meanBefore' in pal else 'not specified'
        rows.append(f"| {name} | {s['width']}×{s['height']} | {s['bytes']:,} | {a['width']}×{a['height']} | {a['bytes']:,} | {pd} |")
    vr = []
    for name, v in videos.items():
        f, l = v['firstVsStill'], v['lastVsStill']
        ff, fl = v['foregroundFitFirstVsStill'], v['foregroundFitLastVsStill']
        vr.append(f"| {name} | {v['width']}×{v['height']} | {v['r_frame_rate']} | {v['duration']} | {v['decodedFrames']} | {v['bytes']:,} | {f['foregroundMaeRgb255']} / {l['foregroundMaeRgb255']} | {ff['foregroundMaeRgb255']} / {fl['foregroundMaeRgb255']} | {f['centroidShiftPx512']} / {l['centroidShiftPx512']} |")
    total_input = sum(x['bytes'] for x in inputs.values())
    total_output = sum(a['bytes'] for a in assets.values())
    positions = [v['center'] for n, v in measurements.items() if n in CAKES]
    spread = np.ptp(np.array(positions), axis=0)
    text = f'''# Rakit Cake asset processing

## Decision and integration contract

Processed existing artwork only; no generated replacement art. Use **complete transparent cake stills + CSS motion**, the explicit README Task A.8 fallback. Video subtraction layers are not exported because framing, silhouettes and pixels fail to register sufficiently. Even independently fitting each endpoint to its own foreground does not establish pixel registration. Subtracting these images would include cake-body changes, not just glaze/topping.

Public contract: `/rakit/manifest.json` (schema version 1), `assets` keyed by source stem, e.g. `assets.cake_dark_oreo.src`; each entry has `src,width,height,frameWidth,frameHeight,offset,fps,frameCount,bytes,transparent,kind,layers,source,bbox`. Cake files are 512×512; icons are 128×128. All offsets `[0,0]`, fps `0`, frame count `1`. `animations` maps each original animation stem to `mode: css-still`, start/end asset keys and the final `static` URL. No `_static` duplicate is necessary: `static` points to the canonical combination still. **Do not stack cake files as layers.** Load combinations on demand (current/next selection); the manifest does not itself implement lazy loading or CSS motion. Parent implements the wipe/drop/crossfade and reduced-motion behavior.

## Inventory and image processing

Found {len([n for n in inputs if n in CAKES])} cake stills, {len([n for n in inputs if n in ICONS])} icons and {len(videos)} MP4 videos. Missing requested source assets: {', '.join(missing) if missing else 'none'}. Package/question-mark icons were not supplied and remain app placeholders.

Cake sources: plain JPG 2000×2000, other PNGs 1264×1264. **Icons are actually 1264×1264 with existing alpha**, rather than the README’s white-background 512×512 description. Preserve their alpha. `ico_frame` has an opaque green center, rather than an empty ring; original decoration is retained.

White removal uses border-connected near-white (`min RGB ≥242`, channel spread ≤13), preserving enclosed cream highlights; a 0.65-source-pixel feather and a 4-source-pixel edge band with nearest-interior-color white-unmatting precede Lanczos reduction. Existing alpha is preserved. All cakes are first mapped to 1264×1264, then the same union-based square crop `{list(common_crop)}` is applied. No individual cake rescale/warp is hidden. Source cake bbox-center spread after canvas normalization: x={spread[0]:.2f}px, y={spread[1]:.2f}px. Some original geometry differences therefore remain.

All icons use the same 128×128 output canvas and centering rule: frame max extent 116px; content max extent 76px, leaving room inside the decorated frame. A common source crop is unsuitable for the different source silhouettes; content is fitted into this common target box. Cake output quality 88, WebP method 6. Every original is untouched; SHA-256 hashes are in `measurements.json`.

## Image sizes and palette measurements

Palette values are the README’s locked swatches. Metric: Euclidean sRGB distance to nearest relevant swatch over opaque pixels at export resolution before WebP encoding, **not perceptual ΔE**. Conservative normalization pulls pixels halfway toward a matching swatch only if their initial distance is ≤48. The report records before/after means, p95, percentage outside threshold and corrected pixel counts in `measurements.json`. Shading, highlights and outliers remain; this is not a claim of exact palette compliance. Almond uses the union of supplied almond swatches to preserve existing shading; exact per-glaze almond recoloring remains limited by inseparable full-composition pixels. The green frame has no locked swatch. Icons contain gradients/decorative details beyond the locked palette.

| Asset | Input px | Input bytes | Output px | Output bytes | Mean swatch distance before → after |
|---|---:|---:|---:|---:|---:|
{chr(10).join(rows)}

Still/icon inputs total **{total_input:,} bytes**; delivered WebP files total **{total_output:,} bytes**, reduction **{100 * (1 - total_output / total_input):.1f}%**. Largest cake: {max(a['bytes'] for a in assets.values() if a['kind'] == 'cake'):,} bytes; largest icon: {max(a['bytes'] for a in assets.values() if a['kind'] == 'icon'):,} bytes. QA sheets and machine measurements are review-only and must not be preloaded by the app. No source MP4 is shipped.

## Video endpoints and registration

Every video is decoded in full with ffmpeg, aspect-preserving 512px fit and white square padding. Stills are also fitted to a 512px square. First/last endpoints are compared against their README-designated stills with **no registration**. Foreground is union of pixels having any RGB channel <235. Table reports mean absolute RGB difference 0–255 over that union; a second comparison independently fits each silhouette to a 448px box to distinguish framing from artwork mismatch. Both comparisons are diagnostics, not proof of extractable layers. Complete metrics include whole-canvas MAE, changed-pixel percentage (>20), silhouette IoU, centroid shifts, first-vs-last differences and adjacent-frame MAE in `measurements.json`. No endpoint color correction is applied before these source measurements.

| Video | Source px | FPS | Seconds | Decoded frames | Input bytes | Foreground MAE first / last | Independently fitted MAE first / last | Raw centroid shift first / last, px512 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
{chr(10).join(vr)}

Videos and stills differ in aspect ratio (see table). A few matching colors or foreground centers do not imply matching local features. The endpoint errors and visible geometry changes make subtraction unsafe. We therefore deliberately skip animation frame exports, layer recomposition tests and claims of additive-layer fidelity. A full-composition final still displays the supplied final artwork directly, subject only to documented background/color/size processing.

## Review artifacts, checks and limitations

- `cake-contact-sheet.jpg`: all processed complete cakes on a cream background.
- `video-endpoints.jpg`: all first/last video frames for registration review.
- `icon-composites-40px.png`: frame plus each content icon, approximately 40px total display extent, for fit/readability review.
- `qa-360px.png`: actual 360px-wide canvas with 240px cakes on cream, green and dark backgrounds to reveal edge contamination. This is asset visual QA; live browser/CSS acceptance belongs to the parent.
- `measurements.json`: exact source geometry, SHA-256, every palette metric and video comparison.

No missing cake/topping assets require recreation for still fallback. For true subtraction-layer video animation the owner must provide registered renders: identical camera, canvas/aspect ratio, fixed base geometry, exact still endpoints and independently exported alpha glaze/topping layers. Re-rendering these sources is **optional for fallback**, necessary for faithful additive layers. An empty-center frame and exact palette variants would also require separate art approval/source correction. No original art was regenerated. No application, database, backend, hosted service or deployment was changed by this script.

## Reproduce

From the app artifact folder: `python scripts/prepare-rakit-assets.py --source "C:/Users/HP/Desktop/fake-cake-handoff/fake-cake-rakit/assets"`. Requires Pillow, numpy, scipy, ffmpeg and ffprobe. Outputs are confined to `public/rakit/` and this document. Run again from the same originals for deterministic measurements and encodings within the same library versions.
'''
    color_rows = ['| Video | Mean nearest-swatch distance | P95 | Outside distance 48 |', '|---|---:|---:|---:|']
    for name, video in videos.items():
        p = video['lastEndpointPalette']
        color_rows.append(f"| {name} | {p['meanDistanceBefore']} | {p['p95DistanceBefore']} | {p['outside48Percent']}% |")
    color_section = '## Video endpoint palette deviations\n\nMeasured on original final video frames after background removal at 512px, before any color correction. These values describe source deviations; no video pixels are shipped or normalized. Metric is the same nearest relevant-swatch sRGB distance used above.\n\n' + '\n'.join(color_rows) + '\n\n'
    motion_guidance = '## Motion without moving the cake\n\nGlaze: keep the previous full still fixed, then reveal the next full still above it with a downward clip-path wipe. Do not translate either cake. Topping: keep the glaze-only still fixed, animate the corresponding transparent ico_topping image above the cake with a short drop/bounce, then crossfade to the final combination still. The icon is a decorative cue, not a registered extracted topping layer. For reduced motion, select the final still immediately.\n\n'
    text = text.replace('## Review artifacts, checks and limitations', color_section + motion_guidance + '## Review artifacts, checks and limitations')
    (ROOT / 'docs' / 'RAKIT-ASSETS.md').write_text(text, encoding='utf-8')
    assert source_hashes == {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files.values()}, 'Original changed during processing'
    print(f'COMPLETE: {len(assets)} assets; {total_output:,} bytes; {len(videos)} videos measured; missing={missing}', flush=True)


if __name__ == '__main__':
    main()
