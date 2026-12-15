"""Composite real airborne pieces onto the canonical glaze still without recoloring its pixels."""
from pathlib import Path
import random, math
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1] / "public/rakit"
OUT = ROOT / "dressed"
OUT.mkdir(exist_ok=True)
# Diameter in the canonical 512px still and number of landed pieces.
STYLES = {"almond": (38, 13), "keju": (29, 46), "oreo": (24, 26),
          "scrumble_redvelvet": (15, 58), "scrumble_greentea": (15, 58)}

def airborne_pieces(sheet):
    pieces = []
    for y in range(0,sheet.height,88*3):
        frame = sheet.crop((0,y,320,y+88))
        labels,_ = ndimage.label(np.asarray(frame)[:,:,3] > 85)
        for idx,box in enumerate(ndimage.find_objects(labels),1):
            if not box: continue
            rows,cols=box
            if rows.start < 2 or rows.stop >= 55 or cols.start < 2 or cols.stop >= 318: continue
            if (labels[box]==idx).sum() < 18: continue
            piece=frame.crop((cols.start,rows.start,cols.stop,rows.stop))
            piece.putalpha(Image.fromarray(np.where(labels[box]==idx,np.asarray(piece)[:,:,3],0).astype('uint8')))
            pieces.append(piece)
    return pieces

for glaze in ("dark","tiramisu"):
    base=Image.open(ROOT/f"cake_{glaze}.webp").convert("RGBA")
    for topping,(size,count) in STYLES.items():
        suffix="_tiramisu" if glaze=="tiramisu" else ""
        pieces=airborne_pieces(Image.open(ROOT/"motion"/f"topping_{topping}_drop{suffix}.webp").convert("RGBA"))
        if not pieces: raise ValueError(topping)
        result=base.copy()
        rng=random.Random(topping)
        for i in range(count):
            angle=i*2.399963+rng.uniform(-.12,.12)
            radius=math.sqrt((i+.5)/count)
            x=262+139*radius*math.cos(angle)
            y=132+36*radius*math.sin(angle)
            piece=rng.choice(pieces)
            scale=size*rng.uniform(.63,1.12)/max(piece.size)
            landed=piece.resize((max(2,round(piece.width*scale)),max(2,round(piece.height*scale*.73))),Image.Resampling.LANCZOS)
            result.alpha_composite(landed,(round(x-landed.width/2),round(y-landed.height/2)))
        path=OUT/f"cake_{glaze}_{topping}.webp"
        result.save(path,lossless=True,exact=True)
        diff=np.any(np.asarray(Image.open(path).convert("RGBA"))!=np.asarray(base),axis=2)
        assert not diff[190:].any() and not diff[:80].any() and diff.sum()>500
        print(path.name,diff.sum())
