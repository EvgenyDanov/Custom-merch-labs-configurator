"""Optional reproducible real-photo holdout; no downloads or private images.

Place astronaut.png, coffee.png, chelsea.png, rocket.jpg from scikit-image
v0.24.0 data in INPUT_DIR. Requires Pillow and NumPy. Creates only a separate
OUTPUT_DIR. Then run check-screen-photo-corpus.mjs on OUTPUT_DIR.
Source/rights: https://scikit-image.org/docs/stable/api/skimage.data.html
"""
from pathlib import Path
import sys
import numpy as np
from PIL import Image

if len(sys.argv) != 3:
    raise SystemExit("usage: python check-screen-photo-corpus.py INPUT_DIR OUTPUT_DIR")
source, target = map(Path, sys.argv[1:])
target.mkdir(parents=True, exist_ok=True)
for name in ("astronaut.png", "coffee.png", "rocket.jpg", "chelsea.png"):
    path = source / name
    im = Image.open(path).convert("RGB")
    im.thumbnail((512, 512))
    a = np.asarray(im).astype(np.float32) / 255
    g = (a @ np.array([.2126, .7152, .0722]))[..., None]
    # Color grading preserves independent source chroma rather than simply
    # mapping every pixel to a single one-dimensional ink density.
    for label, end in (("warm", np.array([1., .73, .47])), ("cool", np.array([.49, .74, 1.]))):
        b = np.clip((.46*a + .54*g)*end + (1-end)*g*g*.48, 0, 1)
        Image.fromarray(np.uint8(b*255+.5)).save(target / (path.stem + "-" + label + ".png"))
    for label, col in (("mono", [0, 0, 0]), ("ink-tint", [15, 72, 129])):
        # Known exact one-pigment ray for negative-control images.
        t = g*np.array([255, 255, 255]) + (1-g)*np.array(col)
        Image.fromarray(np.uint8(t+.5)).save(target / (path.stem + "-" + label + ".png"))
    im.quantize(colors=4, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB").save(target / (path.stem + "-4flat.png"))
    canvas = Image.new("RGB", (512, 512), (233, 219, 179))
    small = im.copy()
    small.thumbnail((175, 175))
    canvas.paste(small, (300, 320))
    canvas.save(target / (path.stem + "-embedded.png"))
    im.save(target / (path.stem + "-full.png"))
