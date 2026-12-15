"""Render an SVG file to a transparent PNG using headless Edge.

Edge's headless screenshot cannot write into paths containing spaces, so the
source is copied to a space-free scratch dir first.

Usage:
    python scripts/render_svg.py <src.svg> <out.png> [width] [height]
"""
import os
import shutil
import subprocess
import sys

SCRATCH = os.path.join(
    os.environ.get("LOCALAPPDATA", r"C:\Users\41017\AppData\Local"),
    "hermes", "cache", "scratch", "render")
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"


def render(src, out, width=1200, height=1900):
    os.makedirs(SCRATCH, exist_ok=True)
    base = os.path.splitext(os.path.basename(src))[0]
    tmp_svg = os.path.join(SCRATCH, f"{base}.svg")
    tmp_png = os.path.join(SCRATCH, f"{base}.png")
    shutil.copyfile(src, tmp_svg)
    cmd = [
        EDGE, "--headless=new", "--disable-gpu", "--no-sandbox",
        "--hide-scrollbars", "--default-background-color=00000000",
        f"--window-size={width},{height}",
        f"--screenshot={tmp_png}",
        "file:///" + tmp_svg.replace("\\", "/").replace(" ", "%20"),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    ok = os.path.exists(tmp_png) and os.path.getsize(tmp_png) > 1000
    if not ok:
        print(r.stdout[-2000:])
        print(r.stderr[-2000:])
        raise SystemExit(f"render failed for {src}")
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    shutil.copyfile(tmp_png, out)
    print(f"rendered {out} ({os.path.getsize(out):,} bytes)")


if __name__ == "__main__":
    src = sys.argv[1]
    out = sys.argv[2]
    w = int(sys.argv[3]) if len(sys.argv) > 3 else 1200
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 1900
    render(src, out, w, h)
