"""Keep the filmed surface, drips and falling pieces over a single plain cake body."""
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "public/rakit"
SOURCE = Path(r"C:/Users/HP/Desktop/fake-cake-handoff/fake-cake-rakit/assets")
OUT = ASSETS / "motion"
BASE = Image.open(ASSETS / "cake_plain.webp").convert("RGBA")
PAD = 96
HEIGHT = 608
WIDTH = 512


def cake_bounds(mask):
    contours, _ = cv2.findContours(mask.astype("uint8"), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return cv2.boundingRect(max(contours, key=cv2.contourArea))


def prepare(path):
    capture = cv2.VideoCapture(str(path))
    fps = capture.get(cv2.CAP_PROP_FPS)
    ok, frame = capture.read()
    if not ok:
        raise ValueError(path)
    first = cv2.resize(frame, (640, 360))
    x, y, w, h = cake_bounds(first.min(axis=2) < 228)
    # Register the sponge, excluding the broad golden base. The body stays in the still.
    stripe = first[y+int(.54*h):y+int(.59*h)]
    left, _, breadth, _ = cake_bounds(stripe.min(axis=2) < 228)
    base = np.asarray(BASE)
    tx, ty, tw, th = cake_bounds(base[:,:,3] > 128)
    bx, _, bw, _ = cake_bounds(base[ty+int(.54*th):ty+int(.59*th),:,3] > 128)
    scale = bw / breadth
    transform = np.float32([[scale,0,bx-left*scale],[0,scale,PAD+ty-y*scale]])
    rows = np.arange(360)[:,None]
    tiramisu = "tiramisu" in path.stem
    pouring = path.stem.startswith("glaze")
    glaze = "tiramisu" if tiramisu else "dark"
    topping = path.stem.split("_drop")[0].removeprefix("topping_")
    asset = f"cake_{glaze}" if pouring else f"cake_{glaze}_{topping}"
    # A small reference neighborhood tolerates source jitter and compression
    # without marking the original glaze outlines as newly landed toppings.
    kernel = np.ones((5, 5), np.uint8)
    lower = cv2.erode(first, kernel).astype(np.int16)
    upper = cv2.dilate(first, kernel).astype(np.int16)
    columns = np.arange(640)[None, :]
    center = left + breadth / 2
    radius = np.sqrt(np.maximum(0, 1 - ((columns-center) / (.5*breadth))**2))
    landing = y + h*(.16 + .16*radius)
    backdrop = BASE if pouring else Image.open(OUT / f"cake_{glaze}.webp").convert("RGBA")
    dest = OUT / (path.stem + ".webm")
    frames = 0
    with subprocess.Popen(["ffmpeg","-v","error","-y","-f","rawvideo","-pixel_format","bgra",
                           "-video_size",f"{WIDTH}x{HEIGHT}","-framerate",str(fps),"-i","-","-an",
                           "-c:v","libvpx-vp9","-pix_fmt","yuva420p","-auto-alt-ref","0",
                           "-deadline","realtime","-cpu-used","6","-crf","17","-b:v","0",str(dest)],
                          stdin=subprocess.PIPE) as encoder:
        while ok:
            bgr = cv2.resize(frame, (640,360))
            blue, green, red = cv2.split(bgr.astype(np.int16))
            current = bgr.astype(np.int16)
            change = np.maximum(current-upper, lower-current).max(axis=2)
            opacity = np.clip((change.astype(float)-7)/14, 0, 1)
            opacity *= np.clip((244-bgr.min(axis=2).astype(float))/16, 0, 1)
            if pouring:
                # Only the actual stream and newly deposited glaze cover plain cake.
                material = np.clip((224-red)/8,0,1)*np.clip((54-green+blue)/8,0,1) if tiramisu else np.clip((162-red)/12,0,1)
                difference = cv2.absdiff(bgr, first).max(axis=2).astype(float)
                deposit = material * np.clip((difference-8)/12,0,1) * (rows < y+.62*h)
                # Fill highlights enclosed by the moving glaze boundary.
                contours, _ = cv2.findContours((deposit > .48).astype('uint8'),
                                               cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                interior = np.zeros_like(red, dtype=np.uint8)
                cv2.drawContours(interior, contours, -1, 1, cv2.FILLED)
                opacity = np.maximum(deposit, cv2.erode(interior, np.ones((3,3),np.uint8)))
            else:
                opacity *= (rows < landing) & (np.abs(columns-center) < breadth*.55)
            layer = np.dstack((bgr,(opacity*255).astype('uint8')))
            aligned = cv2.warpAffine(layer, transform,(WIDTH,HEIGHT))
            encoder.stdin.write(aligned.tobytes())
            frames += 1
            ok, frame = capture.read()
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(path)
    capture.release()
    # The resting cake is the same composition as the video's last frame.
    final = backdrop.copy()
    surface = Image.fromarray(cv2.cvtColor(aligned[PAD:PAD+512],cv2.COLOR_BGRA2RGBA))
    final.alpha_composite(surface)
    final.save(OUT / (asset+".webp"),lossless=True)
    return dict(src="/rakit/motion/"+dest.name+"?ingredient=3",still="/rakit/motion/"+asset+".webp?ingredient=3")


manifest = {path.stem: prepare(path) for path in sorted(SOURCE.glob("*.mp4"))}
if len(manifest) != 12:
    raise ValueError("Expected twelve handoff videos")
(ROOT / "src/lib/cake-motion.json").write_text(json.dumps(manifest, indent=2)+"\n",encoding="utf-8")
