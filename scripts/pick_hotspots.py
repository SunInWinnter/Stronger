"""Pick manual hotspot points for muscles the artwork labels ambiguously.

The Bougle plates label "Pectoral menor" (which is the serratus anterior in
this illustration), and a few muscles have no usable leader line. This
script renders candidate points onto the artwork so they can be eyeballed
and corrected.
"""
import json
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

IMG = os.path.join(ROOT, "assets", "img")

# candidate points in FULL-image pixel space (1010x3003 / 991x3002)
CANDIDATES = {
    "ant": {
        "serratus": [
            {"x": 250, "y": 900, "note": "lateral rib cage below pec"},
            {"x": 762, "y": 905, "note": "lateral rib cage below pec (right)"},
            {"x": 300, "y": 960, "note": "lower serratus digit"},
        ],
    },
    "post": {
        "abductors": [
            {"x": 250, "y": 1620, "note": "outer glute / hip"},
            {"x": 740, "y": 1620, "note": "outer glute / hip (right)"},
            {"x": 300, "y": 1500, "note": "gluteus medius"},
        ],
        "rotator_cuff": [
            {"x": 300, "y": 700, "note": "infraspinatus, below scapula"},
            {"x": 690, "y": 700, "note": "infraspinatus (right)"},
            {"x": 470, "y": 640, "note": "supraspinatus above scapula"},
        ],
        "calves": [
            {"x": 330, "y": 2290, "note": "gastrocnemius"},
            {"x": 690, "y": 2290, "note": "gastrocnemius (right)"},
            {"x": 340, "y": 2560, "note": "soleus"},
            {"x": 680, "y": 2560, "note": "soleus (right)"},
        ],
    },
}


def render(tag, pts, scale=3):
    im = Image.open(os.path.join(IMG, f"anatomy-{tag}.png")).convert("RGBA")
    bg = Image.new("RGBA", im.size, (245, 246, 250, 255))
    bg.alpha_composite(im)
    d = ImageDraw.Draw(bg)
    for p in pts:
        x, y = p["x"], p["y"]
        d.ellipse([x - 18, y - 18, x + 18, y + 18],
                  fill=(255, 60, 60, 110), outline=(220, 20, 20, 255), width=3)
        d.text((x + 22, y - 8), p.get("note", ""), fill=(20, 20, 20))
    out = bg.convert("RGB").resize((im.width // scale, im.height // scale),
                                   Image.LANCZOS)
    dest = os.path.join(ROOT, "tmp", "render", f"cand_{tag}.png")
    out.save(dest)
    print(tag, "->", dest, out.size)


if __name__ == "__main__":
    for tag, groups in CANDIDATES.items():
        render(tag, [p for v in groups.values() for p in v])
