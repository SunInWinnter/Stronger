"""Crop the tall anatomy PNGs into a friendlier aspect ratio for the UI.

The source artwork is 1:3 (a full standing figure). In a narrow side column
that leaves the body tiny. We crop to the torso region (which holds almost
all the muscle hotspots) and keep the full figure available as a wide
version for wide screens.

Outputs:
  assets/img/anatomy-ant.png       - full figure (original proportions)
  assets/img/anatomy-post.png      - full figure (original proportions)
  assets/img/anatomy-ant-torso.png - cropped torso, front
  assets/img/anatomy-post-torso.png- cropped torso, back
"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

IMG = os.path.join(ROOT, "assets", "img")

# crop boxes as fractions of (width, height) of the source image
CROP = {
    "ant":  (0.00, 0.02, 1.00, 0.68),   # head -> mid-thigh
    "post": (0.00, 0.02, 1.00, 0.68),
}


def crop(tag):
    src = os.path.join(IMG, f"anatomy-{tag}.png")
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    l, t, r, b = CROP[tag]
    box = (int(l * w), int(t * h), int(r * w), int(b * h))
    out = im.crop(box)
    dest = os.path.join(IMG, f"anatomy-{tag}-torso.png")
    out.save(dest)
    print(f"{tag}: {im.size} -> {out.size} ({out.size[0]/out.size[1]:.3f})")
    return out.size


if __name__ == "__main__":
    for tag in ("ant", "post"):
        crop(tag)
