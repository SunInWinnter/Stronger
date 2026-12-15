"""Convert a Wavefront OBJ (single mesh) into the app's compact binary format.

Output: assets/models/body.bin  (format STRG2)
  bytes 0..7    magic "STRG2" + 3 zero bytes   (8-byte header, keeps 4-byte alignment)
  uint32 @8     vertexCount
  uint32 @12    indexCount
  @16           float32 [x,y,z] * vertexCount    positions (centered X/Z, feet y=0, height 1.90)
  then          float32 [x,y,z] * vertexCount    area-weighted vertex normals
  then          uint32 index * indexCount

Normals are precomputed here so the browser does not have to.
"""
import math
import os
import struct
import sys

sys.stdout.reconfigure(encoding="utf-8")

SRC = r"C:\Users\41017\Desktop\3d66.com_JCI54550650689.obj"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "assets", "models")
OUT = os.path.join(OUT_DIR, "body.bin")

TARGET_H = 1.90
MAGIC = bytes([0x53, 0x54, 0x52, 0x47, 0x32, 0x00, 0x00, 0x00])   # "STRG2"

os.makedirs(OUT_DIR, exist_ok=True)

verts = []
faces = []
n_poly = 0

with open(SRC, "r", encoding="utf-8", errors="ignore") as fh:
    for line in fh:
        if line.startswith("v "):
            p = line.split()
            verts.append((float(p[1]), float(p[2]), float(p[3])))
        elif line.startswith("f "):
            p = line.split()[1:]
            idx = []
            for tok in p:
                k = tok.split("/")[0]
                if not k:
                    continue
                i = int(k)
                idx.append(i - 1 if i > 0 else len(verts) + i)
            if len(idx) >= 3:
                n_poly += 1
                for t in range(1, len(idx) - 1):
                    faces.extend((idx[0], idx[t], idx[t + 1]))

print(f"verts={len(verts)} faces(poly)={n_poly} tris={len(faces)//3}")

xs = [v[0] for v in verts]
ys = [v[1] for v in verts]
zs = [v[2] for v in verts]
minx, maxx = min(xs), max(xs)
miny, maxy = min(ys), max(ys)
minz, maxz = min(zs), max(zs)
print(f"size {maxx-minx:.1f} x {maxy-miny:.1f} x {maxz-minz:.1f}")

sx = TARGET_H / (maxy - miny)
cx = (minx + maxx) / 2.0
cz = (minz + maxz) / 2.0

P = [((x - cx) * sx, (y - miny) * sx, (z - cz) * sx) for x, y, z in verts]

# ---------------- area-weighted vertex normals ----------------
nx = [0.0] * len(P)
ny = [0.0] * len(P)
nz = [0.0] * len(P)

t = 0
nf = len(faces)
while t < nf:
    a, b, c = faces[t], faces[t + 1], faces[t + 2]
    t += 3
    ax, ay, az = P[a]
    bx, by, bz = P[b]
    cxx, cyy, czz = P[c]
    ux, uy, uz = bx - ax, by - ay, bz - az
    vx, vy, vz = cxx - ax, cyy - ay, czz - az
    fx = uy * vz - uz * vy
    fy = uz * vx - ux * vz
    fz = ux * vy - uy * vx
    nx[a] += fx; ny[a] += fy; nz[a] += fz
    nx[b] += fx; ny[b] += fy; nz[b] += fz
    nx[c] += fx; ny[c] += fy; nz[c] += fz

pos_bytes = bytearray()
nrm_bytes = bytearray()
for i in range(len(P)):
    x, y, z = P[i]
    pos_bytes += struct.pack("<3f", x, y, z)
    vx, vy, vz = nx[i], ny[i], nz[i]
    ln = math.sqrt(vx * vx + vy * vy + vz * vz)
    if ln < 1e-9:
        vx, vy, vz, ln = 0.0, 1.0, 0.0, 1.0
    nrm_bytes += struct.pack("<3f", vx / ln, vy / ln, vz / ln)

idx_bytes = struct.pack("<%dI" % nf, *faces)

with open(OUT, "wb") as out:
    out.write(MAGIC)
    out.write(struct.pack("<II", len(P), nf))
    out.write(pos_bytes)
    out.write(nrm_bytes)
    out.write(idx_bytes)

print(f"wrote {OUT} {os.path.getsize(OUT)/1048576:.1f} MB  (STRG2, normals included)")
