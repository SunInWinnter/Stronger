"""Parse the Bougle anatomy SVG into: artwork layer + label positions + leader lines."""
import re
import sys
import json

sys.stdout.reconfigure(encoding="utf-8")

path = sys.argv[1] if len(sys.argv) > 1 else "tmp/bougle_ant.svg"
s = open(path, encoding="utf-8", errors="ignore").read()

# split top-level layers by id
for lid in ["layer1", "layer2", "layer3", "layer4"]:
    m = re.search(rf'id="{lid}"', s)
    print(lid, "found" if m else "MISSING")

# Extract layer3 (Text, display:none) content: text elements with x/y and content
i3 = s.find('id="layer3"')
i4 = s.find('id="layer4"')
layer3 = s[i3:i4]
layer2 = s[s.find('id="layer2"'):i3]
layer1 = s[s.find('id="layer1"'):s.find('id="layer2"')]

print("\n=== layer3 text elements ===")
txt_re = re.compile(
    r'<text\b(?P<attrs>[^>]*)>(?P<body>.*?)</text>', re.S)
n = 0
for m in txt_re.finditer(layer3):
    a = m.group("attrs")
    body = re.sub(r"<[^>]+>", "", m.group("body"))
    body = " ".join(body.split())
    if not body:
        continue
    x = re.search(r'\bx="([-\d.]+)"', a)
    y = re.search(r'\by="([-\d.]+)"', a)
    tid = re.search(r'\bid="([^"]+)"', a)
    print(f"{n:>3} id={tid.group(1) if tid else '?':<12} x={x.group(1) if x else '?':<12} y={y.group(1) if y else '?':<12} {body[:70]}")
    n += 1

print("\n=== layer2 (arrows) sample paths ===")
paths2 = re.findall(r'<path\b[^>]*>', layer2)
print("count", len(paths2))
for p in paths2[:8]:
    d = re.search(r'\bd="([^"]{0,160})', p)
    print(" ", (d.group(1) if d else "?")[:160])
    print("   attrs:", re.sub(r'\bd="[^"]*"', 'd="..."', p)[:300])

print("\n=== layer1 path count ===", len(re.findall(r'<path\b', layer1)))
print("=== layer1 first path attrs ===")
print(re.sub(r'\bd="[^"]*"', 'd="..."', re.findall(r'<path\b[^>]*>', layer1)[0])[:400])
