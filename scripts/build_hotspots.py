"""Build clickable hotspot coordinates from the anatomy SVG leader lines.

Pipeline:
  1. read the leader-line endpoints probed from the SVG (layer2 user space)
  2. add the layer's translate to get absolute SVG user space
  3. map SVG user space -> embedded-artwork PNG pixels
  4. attach each leader line to a canonical muscle key
  5. emit assets/data/hotspots.json

The marker sits exactly where the original anatomical leader line terminates,
so clicking it lands on the muscle the artwork points at.
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

OUT = os.path.join(ROOT, "assets", "data")
os.makedirs(OUT, exist_ok=True)

# ---- which leader line (by SVG path id) belongs to which muscle ------------
ANT_MAP = {
    "path5844": "deltoids",          # Deltoide
    "path6258": "pectorals",         # Pectoral major
    "path9232": "pectorals",         # Pectoral menor (serratus/small pec)
    "path6780": "sternocleidomastoid",
    "path6972": "biceps",            # Bíceps braquial
    "path7284": "forearms",          # Braquial
    "path7590": "forearms",          # Pronador redo
    "path7920": "forearms",          # Supinador llarg
    "path8310": "abs",               # Recte major de l'abdomen
    "path8760": "obliques",          # Oblic major (extern)
    "path15118": "obliques",         # Oblic menor (intern)
    "path12538": "hip_flexors",      # Psoes ilíac
    "path11404": "adductors",        # Adductors
    "path10114": "quads",            # Sartori (near quad)
    "path10000": "quads",
    "path13138": "quads",            # Quàdriceps femoral
    "path13414": "quads",
    "path9484": "hip_flexors",       # Pectini
}

POST_MAP = {
    "path6780": "deltoids",          # Deltoide
    "path6972": "traps",             # Trapezi
    "path14202": "traps",            # Elevador de l'escàpula
    "path9232": "rhomboids",         # Romboide
    "path6258": "lats",              # Dorsal ample
    "path11194": "upper_back",       # Espleni del cap
    "path15118": "triceps",          # Tríceps braquial
    "path5844": "forearms",          # Supinador llarg
    "path9484": "glutes",            # Gluti major
    "path7284": "glutes",            # Gluti menor
    "path15726": "adductors",        # Adductor major
    "path12538": "quads",            # Quàdriceps (vast extern)
    "path11404": "quads",
    "path9706": "hamstrings",        # Bíceps femoral
    "path8310": "hamstrings",        # Semitendinós
    "path15294": "hamstrings",       # Semimembranós
    "path11734": "calves",           # Gastrocnemi
    "path12998": "calves",           # Soli
    "path11950": "calves",           # Peroneal curt
    "path10000": "calves",           # Peroneal llarg
}


def layer_translate(svg_text, layer_id):
    m = re.search(rf'<g\b[^>]*id="{layer_id}"[^>]*>', svg_text)
    if not m:
        return 0.0, 0.0
    t = re.search(r'transform="translate\(([-\d.]+),\s*([-\d.]+)\)"', m.group(0))
    if not t:
        return 0.0, 0.0
    return float(t.group(1)), float(t.group(2))


def build(tag, svg_rel, geo_rel, mapping):
    svg_text = open(os.path.join(ROOT, svg_rel), encoding="utf-8",
                    errors="ignore").read()
    geo = json.load(open(os.path.join(ROOT, geo_rel), encoding="utf-8"))
    art = geo["art"]
    tx, ty = layer_translate(svg_text, "layer2")

    # absolute SVG placement of the embedded artwork
    ax = art["x"] + layer_translate(svg_text, "layer1")[0]
    ay = art["y"] + layer_translate(svg_text, "layer1")[1]
    aw, ah = art["w"], art["h"]

    from PIL import Image
    png_w, png_h = Image.open(
        os.path.join(ROOT, "assets", "img", f"anatomy-{tag}.png")).size

    def to_png(sx, sy):
        px = (sx - ax) / aw * png_w
        py = (sy - ay) / ah * png_h
        return round(px, 1), round(py, 1)

    out = {}
    for line in geo["lines"]:
        key = mapping.get(line["id"])
        if not key:
            continue
        sx, sy = line["ex"] + tx, line["ey"] + ty
        px, py = to_png(sx, sy)
        if not (-10 <= px <= png_w + 10 and -10 <= py <= png_h + 10):
            print(f"  ! {tag} {line['id']} -> {key} outside png ({px},{py})")
            continue
        out.setdefault(key, []).append({"x": px, "y": py, "src": line["id"]})

    # also expose the label anchor (start of the leader = the text position)
    return out, (ax, ay, aw, ah), (png_w, png_h)

ant, ant_box, ant_size = build("ant", "tmp/bougle_ant.svg", "tmp/geo2_ant.json", ANT_MAP)
post, post_box, post_size = build("post", "tmp/bougle_post.svg", "tmp/geo2_post.json", POST_MAP)

# The UI shows the torso-cropped artwork, so shift hotspot y into the cropped
# coordinate space (crop removes the top 2% of the full image).
CROP_TOP = 0.02


def shift_to_crop(mapping, src_h, dst_h):
    offset = CROP_TOP * src_h
    out = {}
    for key, pts in mapping.items():
        moved = []
        for p in pts:
            y = p["y"] - offset
            if -20 <= y <= dst_h + 20:
                moved.append({"x": p["x"], "y": round(y, 1), "src": p["src"]})
        if moved:
            out[key] = moved
    return out


ant = shift_to_crop(ant, ant_size[1], 1982)
post = shift_to_crop(post, post_size[1], 1982)

print("ANT png", ant_size, "hotspots:")
for k, v in ant.items():
    print(f"  {k:<20} {[(p['x'], p['y']) for p in v]}")
print("POST png", post_size, "hotspots:")
for k, v in post.items():
    print(f"  {k:<20} {[(p['x'], p['y']) for p in v]}")

json.dump({"ant": ant, "post": post}, open(os.path.join(OUT, "hotspots.json"),
                                           "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print("\nwrote assets/data/hotspots.json")
