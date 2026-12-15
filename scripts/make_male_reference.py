"""Turn the uploaded reference figure's long hair into a short male haircut.

Input : C:/Users/41017/AppData/Roaming/Hermes/composer-images/image_790295.png
Output: assets/img/reference-male.png  (saved inside the project folder)

Approach (keeps the artist's original line quality):
  1. keep every original stroke of the face and skull,
  2. paint the hair region with hair colour, clipped to a short-crop mask
     that follows the skull and ends at a natural crop line,
  3. re-stroke the crop line so the haircut edge is crisp.
Only PIL is used (no numpy).
"""
import collections
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

SRC = r"C:\Users\41017\AppData\Roaming\Hermes\composer-images\image_790295.png"
OUT = os.path.join(ROOT, "assets", "img", "reference-male.png")

INK = (68, 71, 79)
HAIR = (74, 78, 88)

im = Image.open(SRC).convert("RGB")
px = im.load()


# ---------------------------------------------------------------- helpers
def ink_at(x, y):
    r, g, b = px[x, y]
    return (r + g + b) < 690


# --- 1. light (background/face) mask inside the head box --------------------
light = Image.new("L", im.size, 0)
lp = light.load()
for y in range(0, 215):
    for x in range(265, 420):
        r, g, b = px[x, y]
        if (r + g + b) > 690:
            lp[x, y] = 255

# flood fill the face interior starting from the centre of the face oval
# (the seed sits below the fringe so the fill cannot leak into the hair)
face = Image.new("L", im.size, 0)
fp = face.load()
q = collections.deque([(340, 92)])
seen = set()
while q:
    x, y = q.popleft()
    if (x, y) in seen or not (265 <= x < 420 and 0 <= y < 215):
        continue
    seen.add((x, y))
    if not lp[x, y]:
        continue
    fp[x, y] = 255
    q.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])
# keep the fill inside the face oval only (no leaking into the fringe)
face = face.filter(ImageFilter.GaussianBlur(1.2)).point(lambda v: 255 if v > 110 else 0)
face_clip = Image.new("L", im.size, 0)
ImageDraw.Draw(face_clip).ellipse((300, 42, 380, 124), fill=255)
face = ImageChops.multiply(face, face_clip)
face = face.filter(ImageFilter.GaussianBlur(1.0)).point(lambda v: 255 if v > 110 else 0)

# --- 2. ink mask inside the head box ---------------------------------------
ink_mask = Image.new("L", im.size, 0)
ip = ink_mask.load()
for y in range(0, 215):
    for x in range(265, 420):
        if ink_at(x, y):
            ip[x, y] = 255
ink_mask = ink_mask.filter(ImageFilter.GaussianBlur(0.6)).point(lambda v: 255 if v > 60 else 0)

# hair strokes = head ink minus the face interior
hair_strokes = ImageChops.subtract(ink_mask, face)

# --- 3. crop line: short crop ends behind the ears --------------------------
CROP = [(281, 97), (295, 90), (312, 87), (331, 86), (353, 87),
        (372, 90), (388, 96), (401, 106)]


def crop_y(x):
    """Interpolate the crop line height at column x."""
    if x <= CROP[0][0]:
        return CROP[0][1]
    if x >= CROP[-1][0]:
        return CROP[-1][1]
    for i in range(len(CROP) - 1):
        x0, y0 = CROP[i]
        x1, y1 = CROP[i + 1]
        if x0 <= x <= x1:
            t = (x - x0) / (x1 - x0)
            return y0 + (y1 - y0) * t
    return CROP[-1][1]


above_crop = Image.new("L", im.size, 0)
ap = above_crop.load()
for x in range(260, 425):
    y = int(crop_y(x))
    for yy in range(0, max(0, y)):
        ap[x, yy] = 255

# hair region = (everything above the crop line inside the skull)
#                MINUS the face oval
# This paints a solid short crop instead of tracing individual strands.
skull_fill = Image.new("L", im.size, 0)
ImageDraw.Draw(skull_fill).ellipse((280, 2, 402, 156), fill=255)
skull_fill = ImageChops.multiply(skull_fill, above_crop)
hair_region = ImageChops.subtract(skull_fill, face)
hair_region = hair_region.filter(ImageFilter.GaussianBlur(0.8))
hair_region = hair_region.point(lambda v: 255 if v > 90 else 0)

# --- 4. paint the short hair ------------------------------------------------
im.paste(Image.new("RGB", im.size, HAIR), (0, 0), hair_region)

# --- 4b. wipe the long strands that hang below the crop line ---------------
# (they are the two vertical hair locks beside the neck in the original)
d = ImageDraw.Draw(im)
for x0, x1, y0, y1 in [(292, 306, 92, 150), (374, 390, 92, 150)]:
    d.rectangle([x0, y0, x1, y1], fill=(233, 235, 239))
# re-draw the shoulders/strap line that the erase may have clipped
d.line([(300, 150), (296, 160)], fill=INK, width=3)
d.line([(382, 150), (386, 160)], fill=INK, width=3)

# --- 5. re-stroke the crop line ---------------------------------------------
d.line(CROP, fill=INK, width=3, joint="curve")

im.save(OUT)
print("wrote", OUT, im.size)
