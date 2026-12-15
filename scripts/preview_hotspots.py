"""Render hotspot markers onto the anatomy PNGs for visual verification."""
import json
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

hs = json.load(open(os.path.join(ROOT, "assets", "data", "hotspots.json"),
                    encoding="utf-8"))

for tag in ("ant", "post"):
    src = os.path.join(ROOT, "assets", "img", f"anatomy-{tag}-torso.png")
    im = Image.open(src).convert("RGBA")
    bg = Image.new("RGBA", im.size, (245, 246, 250, 255))
    bg.alpha_composite(im)
    d = ImageDraw.Draw(bg)
    for key, pts in hs[tag].items():
        for p in pts:
            x, y = p["x"], p["y"]
            d.ellipse([x - 20, y - 20, x + 20, y + 20],
                      fill=(255, 60, 60, 90), outline=(220, 20, 20, 255), width=4)
    out = bg.convert("RGB").resize((im.width // 2, im.height // 2), Image.LANCZOS)
    dest = os.path.join(ROOT, "tmp", "render", f"hot_{tag}.png")
    out.save(dest)
    print(tag, "->", dest, out.size)
