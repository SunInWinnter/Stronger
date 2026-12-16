"""End-to-end verification of the Stronger app's local asset library.

Checks every referenced file exists, every GIF is a valid animated GIF,
and the JSON payloads are internally consistent.
"""
import json
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.stdout.reconfigure(encoding="utf-8")

DATA = os.path.join(ROOT, "assets", "data")
fail = []


def check(cond, msg):
    if cond:
        print(f"  OK   {msg}")
    else:
        print(f"  FAIL {msg}")
        fail.append(msg)


print("=== files ===")
for rel in ["index.html", "README.md", "assets/css/app.css", "assets/js/app.js",
            "assets/data/muscles.json", "assets/data/exercises.json",
            "assets/data/hotspots.json", "assets/img/anatomy-ant.png",
            "assets/img/anatomy-post.png", "assets/img/anatomy-ant-torso.png",
            "assets/img/anatomy-post-torso.png"]:
    p = os.path.join(ROOT, rel)
    check(os.path.exists(p) and os.path.getsize(p) > 0, f"{rel} exists")

muscles = json.load(open(os.path.join(DATA, "muscles.json"), encoding="utf-8"))
exs = json.load(open(os.path.join(DATA, "exercises.json"), encoding="utf-8"))
hs = json.load(open(os.path.join(DATA, "hotspots.json"), encoding="utf-8"))

print("\n=== payload shape ===")
check(len(muscles) == 21, f"muscles: {len(muscles)}")
check(len(exs) == 1324, f"exercises: {len(exs)}")
mkeys = {m["key"] for m in muscles}
check(all(m.get("zh") and m.get("en") for m in muscles), "every muscle has zh+en name")

print("\n=== muscle references ===")
bad = [e["id"] for e in exs if e["target"] not in mkeys]
check(not bad, f"all target muscles exist ({len(bad)} bad)")
bad2 = [(e["id"], s) for e in exs for s in e["secondary"] if s not in mkeys]
check(not bad2, f"all secondary muscles exist ({len(bad2)} bad)")
bad3 = [k for v in hs.values() for k in v if k not in mkeys]
check(not bad3, f"all hotspot muscles exist ({bad3})")

print("\n=== chinese text ===")
check(all(e["name"] and any("\u4e00" <= ch <= "\u9fff" for ch in e["name"]) for e in exs),
      "every exercise has a Chinese name")
check(all(e["steps"] for e in exs), "every exercise has Chinese steps")
check(all(e["summary"] for e in exs), "every exercise has a Chinese summary")
check(all(e["technique"] and e["technique"]["cues"] for e in exs),
      "every exercise has technique cues")

print("\n=== gifs ===")
missing = [e["gif"] for e in exs if not os.path.exists(os.path.join(ROOT, e["gif"]))]
check(not missing, f"all gif files present ({len(missing)} missing)")

bad_gif = []
no_anim = []
for e in exs:
    p = os.path.join(ROOT, e["gif"])
    try:
        with open(p, "rb") as f:
            if f.read(3) != b"GIF":
                bad_gif.append(e["gif"])
                continue
        im = Image.open(p)
        if getattr(im, "n_frames", 1) < 2:
            no_anim.append(e["gif"])
    except Exception as ex:  # noqa: BLE001
        bad_gif.append(f"{e['gif']}: {ex}")
check(not bad_gif, f"all gifs are valid GIF ({len(bad_gif)} bad)")
check(not no_anim, f"all gifs are animated ({len(no_anim)} static)")
print(f"       total gif size: {sum(os.path.getsize(os.path.join(ROOT, e['gif'])) for e in exs)/1e6:.1f} MB")

print("\n=== anatomy images ===")
for tag, nat in (("ant", (1010, 1982)), ("post", (991, 1981))):
    p = os.path.join(ROOT, f"assets/img/anatomy-{tag}-torso.png")
    im = Image.open(p)
    check(im.size == nat, f"anatomy-{tag}-torso.png size {im.size} == {nat}")
    a = im.convert("RGBA").split()[3]
    check(a.getextrema()[0] == 0, f"anatomy-{tag}-torso.png has transparent pixels")
    pts = hs[tag]
    inside = all(0 <= q["x"] <= nat[0] and 0 <= q["y"] <= nat[1]
                 for v in pts.values() for q in v)
    check(inside, f"anatomy-{tag} hotspots inside the image bounds")
    check(len(pts) > 0, f"anatomy-{tag} has {len(pts)} muscles with hotspots")

print("\n=== coverage ===")
hit = {k for v in hs.values() for k in v}
targets = {e["target"] for e in exs}
secs = {s for e in exs for s in e["secondary"]}
print(f"  muscles with hotspots: {len(hit)} / {len(muscles)}")
print(f"  muscles that are a target in >=1 exercise: {len(targets)} / {len(muscles)}")
print(f"  muscles that are a secondary in >=1 exercise: {len(secs)} / {len(muscles)}")
no_hot = sorted(mkeys - hit)
if no_hot:
    print(f"  (no hotspot on figure, still selectable via list): {no_hot}")

print("\n" + "=" * 52)
if fail:
    print(f"FAILED: {len(fail)} check(s)")
    for f in fail:
        print("  -", f)
    sys.exit(1)
print("ALL CHECKS PASSED")
