"""Extract the embedded raster artwork from the Bougle anatomy SVGs.

Each SVG wraps a PNG (the Gray's Anatomy muscle plates) as a base64 <image>.
We pull it out to a standalone transparent PNG and report its pixel size and
alpha coverage, so the HTML can position hotspots against the real artwork.
"""
import base64
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

from PIL import Image  # noqa: E402

OUT = os.path.join(ROOT, "assets", "img")
os.makedirs(OUT, exist_ok=True)

info = {}
for tag, src in (("ant", "tmp/bougle_ant.svg"), ("post", "tmp/bougle_post.svg")):
    s = open(os.path.join(ROOT, src), encoding="utf-8", errors="ignore").read()
    m = re.search(r'<image\b[^>]*xlink:href="data:image/png;base64,([^"]+)"', s)
    if not m:
        print(f"{tag}: no embedded image found")
        continue
    raw = base64.b64decode(m.group(1))
    dest = os.path.join(OUT, f"anatomy-{tag}.png")
    with open(dest, "wb") as f:
        f.write(raw)
    im = Image.open(dest).convert("RGBA")
    alpha = im.split()[3]
    bbox = alpha.getbbox()
    info[tag] = {"png": dest, "size": im.size, "alphaBBox": bbox}
    print(f"{tag}: {im.size}  alpha-bbox={bbox}  {len(raw):,} bytes -> {dest}")

    # where the image sits inside the SVG user space
    img_tag = re.search(r'<image\b[^>]*>', s).group(0)
    x = float(re.search(r'\bx="([-\d.]+)"', img_tag).group(1))
    y = float(re.search(r'\by="([-\d.]+)"', img_tag).group(1))
    w = float(re.search(r'\bwidth="([-\d.]+)"', img_tag).group(1))
    h = float(re.search(r'\bheight="([-\d.]+)"', img_tag).group(1))
    tr = re.search(r'<g\b[^>]*id="layer1"[^>]*transform="translate\(([-\d.]+),([-\d.]+)\)"',
                   s)
    tx, ty = (float(tr.group(1)), float(tr.group(2))) if tr else (0.0, 0.0)
    info[tag].update({"svgX": x, "svgY": y, "svgW": w, "svgH": h,
                      "layerTranslate": [tx, ty]})
    print(f"    svg place: x={x} y={y} w={w} h={h}  layer1 translate=({tx},{ty})")
    print(f"    absolute: x={x+tx:.2f} y={y+ty:.2f} w={w} h={h}")

json.dump(info, open(os.path.join(ROOT, "tmp", "artwork.json"), "w",
                     encoding="utf-8"), ensure_ascii=False, indent=1)
print("\nwrote tmp/artwork.json")
