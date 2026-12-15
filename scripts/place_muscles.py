"""解剖锚点 → 贴合模型表面的肌肉贴面

读取 assets/models/body.bin，按解剖锚点在切平面上铺 N×N 网格，把每个网格点
沿法线吸附到最近的模型顶点，再按网格连成三角面。贴面完全服帖人体曲面，
不会出现穹顶被体表切出的月牙。

输出 assets/models/muscles.json
  { "mesh": {...},
    "patches": [ {"key":.., "c":[x,y,z], "n":[..], "v":[[x,y,z],...], "t":[[a,b,c],...] } ] }
"""
import json
import math
import os
import struct
import sys

sys.stdout.reconfigure(encoding="utf-8")

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BIN = os.path.join(ROOT, "assets", "models", "body.bin")
OUT = os.path.join(ROOT, "assets", "models", "muscles.json")

GRID = 9
LIFT = 0.006

# key, x, y, z(±), 半宽, 半高, rot(deg)
ANCHORS = [
    ("pectorals", 0.102, 1.425, 0.150, 0.080, 0.055, -12),
    ("pectorals", -0.102, 1.425, 0.150, 0.080, 0.055, 12),
    ("abs", 0.037, 1.338, 0.150, 0.030, 0.022, 0),
    ("abs", -0.037, 1.338, 0.150, 0.030, 0.022, 0),
    ("abs", 0.037, 1.278, 0.155, 0.032, 0.022, 0),
    ("abs", -0.037, 1.278, 0.155, 0.032, 0.022, 0),
    ("abs", 0.037, 1.218, 0.150, 0.032, 0.022, 0),
    ("abs", -0.037, 1.218, 0.150, 0.032, 0.022, 0),
    ("obliques", 0.134, 1.258, 0.110, 0.028, 0.055, 12),
    ("obliques", -0.134, 1.258, 0.110, 0.028, 0.055, -12),
    ("serratus", 0.152, 1.382, 0.120, 0.022, 0.012, 34),
    ("serratus", 0.158, 1.348, 0.124, 0.022, 0.012, 34),
    ("serratus", 0.162, 1.314, 0.120, 0.022, 0.012, 34),
    ("serratus", -0.152, 1.382, 0.120, 0.022, 0.012, -34),
    ("serratus", -0.158, 1.348, 0.124, 0.022, 0.012, -34),
    ("serratus", -0.162, 1.314, 0.120, 0.022, 0.012, -34),
    ("hip_flexors", 0.072, 1.050, 0.120, 0.026, 0.026, 0),
    ("hip_flexors", -0.072, 1.050, 0.120, 0.026, 0.026, 0),
    ("sternocleidomastoid", 0.036, 1.632, 0.070, 0.012, 0.030, 14),
    ("sternocleidomastoid", -0.036, 1.632, 0.070, 0.012, 0.030, -14),
    ("deltoids", 0.322, 1.500, 0.040, 0.050, 0.055, 0),
    ("deltoids", -0.322, 1.500, 0.040, 0.050, 0.055, 0),
    ("biceps", 0.352, 1.350, 0.040, 0.026, 0.050, 0),
    ("biceps", -0.352, 1.350, 0.040, 0.026, 0.050, 0),
    ("forearms", 0.412, 1.140, 0.030, 0.022, 0.048, 0),
    ("forearms", -0.412, 1.140, 0.030, 0.022, 0.048, 0),
    ("quads", 0.100, 0.668, 0.098, 0.044, 0.100, 0),
    ("quads", -0.100, 0.668, 0.098, 0.044, 0.100, 0),
    ("adductors", 0.036, 0.664, 0.090, 0.020, 0.078, 0),
    ("adductors", -0.036, 0.664, 0.090, 0.020, 0.078, 0),
    ("traps", 0.132, 1.530, 0.010, 0.048, 0.016, 0),
    ("traps", -0.132, 1.530, 0.010, 0.048, 0.016, 0),
    ("upper_back", 0.000, 1.452, -0.140, 0.082, 0.048, 0),
    ("rhomboids", 0.046, 1.418, -0.145, 0.024, 0.040, 8),
    ("rhomboids", -0.046, 1.418, -0.145, 0.024, 0.040, -8),
    ("lats", 0.108, 1.348, -0.140, 0.044, 0.082, -8),
    ("lats", -0.108, 1.348, -0.140, 0.044, 0.082, 8),
    ("rotator_cuff", 0.196, 1.470, -0.105, 0.024, 0.024, 0),
    ("rotator_cuff", -0.196, 1.470, -0.105, 0.024, 0.024, 0),
    ("triceps", 0.352, 1.338, -0.030, 0.024, 0.052, 0),
    ("triceps", -0.352, 1.338, -0.030, 0.024, 0.052, 0),
    ("glutes", 0.076, 0.886, -0.120, 0.052, 0.050, 0),
    ("glutes", -0.076, 0.886, -0.120, 0.052, 0.050, 0),
    ("hamstrings", 0.096, 0.668, -0.082, 0.040, 0.098, 0),
    ("hamstrings", -0.096, 0.668, -0.082, 0.040, 0.098, 0),
    ("abductors", 0.158, 0.790, -0.045, 0.024, 0.060, 0),
    ("abductors", -0.158, 0.790, -0.045, 0.024, 0.060, 0),
]

with open(BIN, "rb") as f:
    data = f.read()
n_v, n_i = struct.unpack_from("<II", data, 8)
pos = struct.unpack_from("<%df" % (n_v * 3), data, 16)
nrm = struct.unpack_from("<%df" % (n_v * 3), data, 16 + n_v * 12)
print(f"mesh {n_v} verts / {n_i // 3} tris")

CELL = 0.03
grid = {}
for i in range(n_v):
    grid.setdefault((int(pos[i * 3] // CELL), int(pos[i * 3 + 1] // CELL),
                     int(pos[i * 3 + 2] // CELL)), []).append(i)


def nearest(x, y, z, max_r=20):
    cx, cy, cz = int(x // CELL), int(y // CELL), int(z // CELL)
    best, bd = -1, 1e18
    r = 0
    while r <= max_r:
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                for dz in range(-r, r + 1):
                    if r > 0 and max(abs(dx), abs(dy), abs(dz)) != r:
                        continue
                    for vi in grid.get((cx + dx, cy + dy, cz + dz), ()):
                        vx, vy, vz = pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]
                        d = (vx - x) ** 2 + (vy - y) ** 2 + (vz - z) ** 2
                        if d < bd:
                            bd, best = d, vi
        if best >= 0 and math.sqrt(bd) < (r - 0.3) * CELL:
            break
        r += 1
    return best, (math.sqrt(bd) if best >= 0 else 1e9)


def basis(n):
    up = (0.0, 1.0, 0.0) if abs(n[1]) < 0.9 else (1.0, 0.0, 0.0)
    t1 = (n[1] * up[2] - n[2] * up[1], n[2] * up[0] - n[0] * up[2], n[0] * up[1] - n[1] * up[0])
    l = math.sqrt(t1[0] ** 2 + t1[1] ** 2 + t1[2] ** 2) or 1.0
    t1 = (t1[0] / l, t1[1] / l, t1[2] / l)
    t2 = (n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0])
    return t1, t2


patches = []
far = []
for key, ax, ay, az, hw, hh, rot in ANCHORS:
    vi, dist = nearest(ax, ay, az)
    if vi < 0:
        continue
    sx, sy, sz = pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]
    n = (nrm[vi * 3], nrm[vi * 3 + 1], nrm[vi * 3 + 2])
    ln = math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2) or 1.0
    n = (n[0] / ln, n[1] / ln, n[2] / ln)
    if dist > 0.05:
        far.append((key, round(dist, 3)))

    t1, t2 = basis(n)
    if rot:
        a = math.radians(rot)
        ca, sa = math.cos(a), math.sin(a)
        t1, t2 = ((t1[0] * ca + t2[0] * sa, t1[1] * ca + t2[1] * sa, t1[2] * ca + t2[2] * sa),
                  (-t1[0] * sa + t2[0] * ca, -t1[1] * sa + t2[1] * ca, -t1[2] * sa + t2[2] * ca))

    verts = []
    index_of = {}
    for j in range(GRID):
        v = -1 + 2 * j / (GRID - 1)
        for i in range(GRID):
            u = -1 + 2 * i / (GRID - 1)
            if u * u + v * v > 1.02:
                continue
            px = sx + t1[0] * u * hw + t2[0] * v * hh + n[0] * 0.02
            py = sy + t1[1] * u * hw + t2[1] * v * hh + n[1] * 0.02
            pz = sz + t1[2] * u * hw + t2[2] * v * hh + n[2] * 0.02
            vi2, _ = nearest(px, py, pz, 8)
            if vi2 < 0:
                continue
            index_of[(i, j)] = len(verts)
            verts.append([
                round(pos[vi2 * 3] + nrm[vi2 * 3] * LIFT, 4),
                round(pos[vi2 * 3 + 1] + nrm[vi2 * 3 + 1] * LIFT, 4),
                round(pos[vi2 * 3 + 2] + nrm[vi2 * 3 + 2] * LIFT, 4),
            ])

    tris = []
    for j in range(GRID - 1):
        for i in range(GRID - 1):
            a = index_of.get((i, j)); b = index_of.get((i + 1, j))
            c = index_of.get((i + 1, j + 1)); d = index_of.get((i, j + 1))
            if a is None or b is None or c is None or d is None:
                continue
            tris.append([a, b, c])
            tris.append([a, c, d])

    if tris:
        patches.append({
            "key": key,
            "c": [round(sx, 4), round(sy, 4), round(sz, 4)],
            "n": [round(n[0], 4), round(n[1], 4), round(n[2], 4)],
            "v": verts,
            "t": tris,
        })

hd = max(pos[i * 3 + 1] for i in range(n_v))
payload = {"mesh": {"h": round(hd, 3), "verts": n_v, "tris": n_i // 3}, "patches": patches}
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

print(f"patches {len(patches)} ; 顶点合计 {sum(len(p['v']) for p in patches)}")
print("吸附偏远的锚点:", far)
print("wrote", OUT, os.path.getsize(OUT), "bytes")
