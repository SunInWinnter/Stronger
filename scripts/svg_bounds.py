"""Compute the true drawn bounds of the Bougle anatomy SVG.

The file's viewBox does not match the artwork (the figure is clipped when
rendered at the declared viewBox). We:
  1. read all path `d` attributes and their transforms
  2. approximate the bounding box of the path data (control points +
     quadratic/cubic extrema are good enough for framing)
  3. also probe the rendered PNG alpha channel for the real pixel bounds

Usage:
    python scripts/svg_bounds.py <svg> [png]
"""
import re
import sys


def path_bbox(d):
    """Approximate bbox of a path's coordinate numbers (control-point hull)."""
    nums = []
    for m in re.finditer(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?', d):
        nums.append(float(m.group(0)))
    if len(nums) < 4:
        return None
    xs = nums[0::2]
    ys = nums[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def transform_bbox(bbox, transform):
    """Apply an SVG translate/scale transform to a bbox."""
    x0, y0, x1, y1 = bbox
    if not transform:
        return bbox
    nums = [float(v) for v in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?', transform)]
    if 'translate' in transform and len(nums) >= 2:
        tx, ty = nums[0], nums[1]
        return x0 + tx, y0 + ty, x1 + tx, y1 + ty
    return bbox


def main():
    svg = sys.argv[1]
    png = sys.argv[2] if len(sys.argv) > 2 else None
    s = open(svg, encoding="utf-8", errors="ignore").read()

    # Walk elements, tracking the nearest ancestor transform.
    # Simple approach: split on layer boundaries and use the layer transform.
    layer_tr = {}
    for m in re.finditer(r'id="(layer\d)"[^>]*?(?:transform="([^"]*)")?', s):
        pass
    # find each layer's transform attribute (it appears after id= sometimes)
    for m in re.finditer(r'<g\b[^>]*id="(layer\d)"[^>]*>', s):
        tag = m.group(0)
        t = re.search(r'transform="([^"]*)"', tag)
        layer_tr[m.group(1)] = t.group(1) if t else ""

    # path elements inside layer1 (the drawing)
    i1 = s.find('id="layer1"')
    i2 = s.find('id="layer2"')
    layer1 = s[i1:i2] if i1 >= 0 and i2 > i1 else s

    lt = layer_tr.get("layer1", "")
    nums = [float(v) for v in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?', lt)]
    tx, ty = (nums[0], nums[1]) if len(nums) >= 2 else (0.0, 0.0)

    xs, ys = [], []
    for m in re.finditer(r'<path\b[^>]*?\bd="([^"]*)"', layer1):
        bb = path_bbox(m.group(1))
        if bb:
            xs += [bb[0] + tx, bb[2] + tx]
            ys += [bb[1] + ty, bb[3] + ty]
    print(f"layer1 transform: {lt}")
    if xs:
        print(f"control-hull bbox: x {min(xs):.2f}..{max(xs):.2f}  "
              f"y {min(ys):.2f}..{max(ys):.2f}  (n={len(xs)//2})")

    # Embedded raster image (the anatomy photo) position
    for m in re.finditer(r'<image\b[^>]*>', layer1):
        tag = m.group(0)
        x = re.search(r'\bx="([-\d.]+)"', tag)
        y = re.search(r'\by="([-\d.]+)"', tag)
        w = re.search(r'\bwidth="([-\d.]+)"', tag)
        h = re.search(r'\bheight="([-\d.]+)"', tag)
        print("embedded image:", x and x.group(1), y and y.group(1),
              w and w.group(1), h and h.group(1))

    if png:
        from PIL import Image
        im = Image.open(png).convert("RGBA")
        a = im.split()[3]
        print("png size:", im.size)
        print("alpha bbox:", a.getbbox())


if __name__ == "__main__":
    main()
