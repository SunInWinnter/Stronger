"""Build the final exercise list (gif filenames) and the enriched dataset.

Outputs:
  tmp/gif_list.txt     - one gif filename per line, for the bulk downloader
  tmp/exercises_enriched.json - exercises with canonical muscles + difficulty
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from muscle_taxonomy import canonical, MUSCLES  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = json.load(open(os.path.join(BASE, "tmp", "exercises.json"), encoding="utf-8"))
B = json.load(open(os.path.join(BASE, "tmp", "free_ex_db.json"), encoding="utf-8"))


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(s).lower())).strip()


# ---- difficulty / mechanic from the free-exercise-db (has level + mechanic)
bmap = {}
for r in B:
    bmap.setdefault(norm(r["name"]), r)


def best_match(name):
    """Exact normalized match, else token-overlap best match."""
    n = norm(name)
    if n in bmap:
        return bmap[n], 1.0
    nt = set(n.split())
    best, score = None, 0.0
    for k, v in bmap.items():
        kt = set(k.split())
        if not kt:
            continue
        inter = len(nt & kt)
        if not inter:
            continue
        j = inter / len(nt | kt)
        if j > score:
            best, score = v, j
    return (best, score) if score >= 0.5 else (None, score)


# ---- heuristic difficulty for the rest (score-based, re-audited)
# 拉伸/灵活性永远初级
EASY_ALWAYS = ("stretch", "sling", "mobility", "foam roll", "cat cow", "cat-cow",
               "child's pose", "world's greatest")
# 减分：稳定器械、辅助器械
EASY_EQUIP = {"machine", "leverage machine", "assisted", "smith machine",
              "sled machine", "upper body ergometer", "skierg machine"}
BARBELL_FAMILY = {"barbell", "ez barbell", "olympic barbell", "trap bar"}
# 加分特征
HARD_UNILATERAL = ("one arm", "single arm", "single-arm", "one leg", "single leg",
                   "single-leg", "unilateral", "one side", "archer", "typewriter",
                   "dragon", "pistol")
HARD_UNSTABLE = ("stability ball", "bosu", "balance", "wobble", "swiss ball",
                 "on ball", "with ball")
HARD_EXPLOSIVE = ("plyo", "plyometric", "jump", "hop", "bounding", "sprint",
                  "throw", "slam", "clean", "jerk", "snatch", "power clean")
HARD_SKILL = ("muscle-up", "muscle up", "front lever", "back lever", "human flag",
              "planche", "l-sit", "l sit", "skin the cat", "handstand", "stalder",
              "flag", "free stand", "air walk", "pistol", "archer", "typewriter",
              "dragon")
HARD_RISK = ("behind neck", "behind-the-neck", "military press", "push press",
             "overhead squat", "good morning", "deadlift", "hack squat")
HARD_BARBELL_MOVE = ("squat", "press", "deadlift", "clean", "jerk", "snatch")


def heuristic_level(r):
    name = r["name"].lower()
    eq = (r.get("equipment") or "").lower()
    cat = (r.get("category") or "").lower()
    if any(h in name for h in EASY_ALWAYS):
        return "beginner"
    if "cardio" in cat or "cardiovascular" in (r.get("target") or ""):
        return "beginner"

    score = 0
    if eq in EASY_EQUIP:
        score -= 1
    if eq in BARBELL_FAMILY:
        score += 1
    if eq == "olympic barbell" or eq == "trap bar":
        score += 1
    if any(h in name for h in HARD_UNILATERAL):
        score += 2
    if eq in ("stability ball", "bosu ball") or any(h in name for h in HARD_UNSTABLE):
        score += 2
    if any(h in name for h in HARD_EXPLOSIVE):
        score += 2
    if any(h in name for h in HARD_SKILL):
        score += 3
    if any(h in name for h in HARD_RISK):
        score += 1
    if eq in BARBELL_FAMILY and any(h in name for h in HARD_BARBELL_MOVE):
        score += 1

    if score <= 0:
        return "beginner"
    if score <= 2:
        return "intermediate"
    return "expert"


# ---- movement-pattern synergists (source secondary data is sparse)
# 按典型发力链补全协同肌，保证「多肌真复合」筛选有数据可匹配
SYNERGY = [
    # (name keywords, extra synergist canonical keys)
    (("bench press", "push-up", "push up", "floor press", "chest press", "dip",
      "svend", "guillotine", "close-grip"), ("triceps", "deltoids")),
    (("shoulder press", "military press", "arnold press", "push press",
      "behind neck press"), ("triceps",)),
    (("row", "pulldown", "pull-down", "pull-up", "pull up", "chin-up", "chin up",
      "high row", "low row"), ("biceps", "forearms")),
    (("curl",), ("forearms",)),
    (("upright row", "shrug"), ("deltoids", "biceps")),
    (("squat", "lunge", "leg press", "split squat", "step-up", "step up"),
     ("glutes", "hamstrings")),
    (("deadlift", "rdl", "good morning"), ("glutes", "hamstrings", "forearms", "traps")),
    (("hip thrust", "bridge", "kickback", "kick back"), ("hamstrings",)),
    (("leg extension",), ("hip_flexors",)),
    (("leg curl",), ("glutes", "calves")),
    (("crunch", "sit-up", "sit up", "v-up", "v up", "leg raise", "knee raise"),
     ("hip_flexors", "obliques")),
    (("plank", "twist", "russian"), ("obliques",)),
    (("swing", "snatch", "clean and jerk", "turkish"), ("glutes", "hamstrings",
      "deltoids", "traps", "quads")),
    (("carry", "farmer", "suitcase"), ("forearms", "traps", "obliques", "abs")),
    (("face pull", "rear delt", "reverse fly"), ("rotator_cuff", "rhomboids")),
    (("lateral raise", "front raise"), ("traps",)),
    (("pushdown", "kickback", "skull crusher", "dip machine"), ("deltoids",)),
]


def synergy_muscles(name):
    n = name.lower()
    out = set()
    for keys, syns in SYNERGY:
        if any(k in n for k in keys):
            out.update(syns)
    return out


def heuristic_mechanic(r):
    t = canonical(r.get("target"))
    if t in ("abs", "upper_back", "lats", "quads", "hamstrings", "glutes",
             "chest", "pectorals"):
        return "compound"
    return "isolation"


out = []
gifs = []
n_exact = 0
for r in A:
    m, score = best_match(r["name"])
    if m and score >= 0.999:
        level = m.get("level")
        mechanic = m.get("mechanic")
        n_exact += 1
    elif m and score >= 0.8:
        # 仅接受高度相似的库外匹配，0.5~0.8 的模糊匹配会污染难度评级
        level = m.get("level")
        mechanic = m.get("mechanic")
    else:
        level = heuristic_level(r)
        mechanic = heuristic_mechanic(r)
    if level not in ("beginner", "intermediate", "expert"):
        level = heuristic_level(r)
    if mechanic not in ("compound", "isolation"):
        mechanic = heuristic_mechanic(r)

    tgt = canonical(r.get("target"))
    if not tgt:
        continue

    sec_raw = [s for s in (r.get("secondary_muscles") or [])]
    sec = []
    for s in sec_raw:
        c = canonical(s)
        if c and c != tgt:
            sec.append(c)
    # 源数据协同肌稀疏，按动作模式的典型发力链补全，
    # 保证「多肌真复合」筛选（所选肌肉全覆盖）有足够数据可匹配
    for syn in synergy_muscles(r["name"]):
        if syn != tgt:
            sec.append(syn)
    sec = sorted(set(sec))

    gif = r["gif_url"].split("/")[-1]
    gifs.append(gif)

    steps_zh = (r.get("instruction_steps") or {}).get("zh") or []
    steps_en = (r.get("instruction_steps") or {}).get("en") or []
    out.append({
        "id": r["id"],
        "name": r["name"],
        "target": tgt,
        "secondary": sec,
        "level": level,
        "mechanic": mechanic,
        "equipment": r.get("equipment"),
        "bodyPart": r.get("body_part"),
        "category": r.get("category"),
        "gif": gif,
        "zh": (r.get("instructions") or {}).get("zh") or "",
        "stepsZh": steps_zh,
        "stepsEn": steps_en,
        "en": (r.get("instructions") or {}).get("en") or "",
    })

print(f"exact level/mechanic joins: {n_exact}/{len(A)}")
print(f"kept {len(out)} exercises with a canonical target")
print(f"muscles covered: {len({o['target'] for o in out})}")

os.makedirs(os.path.join(BASE, "tmp"), exist_ok=True)
with open(os.path.join(BASE, "tmp", "gif_list.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(gifs) + "\n")
json.dump(out, open(os.path.join(BASE, "tmp", "exercises_enriched.json"), "w",
                     encoding="utf-8"), ensure_ascii=False, indent=1)
print("wrote tmp/gif_list.txt and tmp/exercises_enriched.json")

import collections  # noqa: E402
print("levels:", collections.Counter(o["level"] for o in out))
print("mechanics:", collections.Counter(o["mechanic"] for o in out))
print("no zh:", sum(1 for o in out if not o["zh"].strip()))
print("no stepsZh:", sum(1 for o in out if not o["stepsZh"]))
