"""Produce the final offline data bundle for the Stronger app.

Outputs:
  assets/data/muscles.json      - muscle taxonomy (zh/en, anatomy view)
  assets/data/exercises.json    - all exercises with Chinese text + gif path
  assets/data/hotspots.json     - clickable hotspot coords per anatomy figure
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.stdout.reconfigure(encoding="utf-8")

from muscle_taxonomy import MUSCLES  # noqa: E402
from translate_names import translate  # noqa: E402
from technique import build_cue, extra_note  # noqa: E402

OUT = os.path.join(ROOT, "assets", "data")
os.makedirs(OUT, exist_ok=True)

ex = json.load(open(os.path.join(ROOT, "tmp", "exercises_enriched.json"),
                    encoding="utf-8"))

# ---------------------------------------------------------------- muscles
muscles = []
for key, zh, en, view, syns in MUSCLES:
    muscles.append({
        "key": key, "zh": zh, "en": en, "view": view,
        "synonyms": [s for s in syns],
    })
json.dump(muscles, open(os.path.join(OUT, "muscles.json"), "w",
                         encoding="utf-8"), ensure_ascii=False, indent=1)

# ---------------------------------------------------------------- exercises
LEVEL_ZH = {"beginner": "初级", "intermediate": "中级", "expert": "高级"}
LEVEL_ORDER = {"beginner": 0, "intermediate": 1, "expert": 2}
MECH_ZH = {"compound": "复合动作", "isolation": "孤立动作"}
EQ_ZH = {
    "body weight": "自重", "body only": "自重", "assisted": "助力器械",
    "dumbbell": "哑铃", "barbell": "杠铃", "ez barbell": "曲杆杠铃",
    "olympic barbell": "奥林匹克杠铃", "trap bar": "六角杠铃",
    "kettlebell": "壶铃", "cable": "绳索器械", "rope": "绳索",
    "machine": "固定器械", "leverage machine": "杠杆器械",
    "smith machine": "史密斯机", "sled machine": "雪橇机",
    "skierg machine": "SkiErg 划雪机", "upper body ergometer": "上肢功率车",
    "band": "弹力带", "resistance band": "弹力带",
    "medicine ball": "药球", "stability ball": "健身球", "bosu ball": "半圆平衡球",
    "roller": "腹肌轮", "wheel roller": "腹肌轮",
    "weighted": "负重", "hammer": "锤铃", "tire": "轮胎",
}
EQ_DEFAULT = "其他器械"

out = []
for r in ex:
    zh_name = translate(r["name"], r["id"])
    cue = build_cue(r["name"], zh_name)
    note = extra_note(r["name"])
    if note:
        cue["cues"] = [note] + cue["cues"]
    eq = (r.get("equipment") or "").lower()
    out.append({
        "id": r["id"],
        "name": zh_name,
        "nameEn": r["name"],
        "target": r["target"],
        "secondary": r["secondary"],
        "level": r["level"],
        "levelZh": LEVEL_ZH[r["level"]],
        "levelOrder": LEVEL_ORDER[r["level"]],
        "mechanic": r["mechanic"],
        "mechanicZh": MECH_ZH[r["mechanic"]],
        "equipment": r.get("equipment") or "",
        "equipmentZh": EQ_ZH.get(eq, r.get("equipment") or EQ_DEFAULT),
        "bodyPart": r.get("bodyPart") or "",
        "gif": f"assets/gifs/{r['gif']}",
        "steps": r.get("stepsZh") or [],
        "summary": r.get("zh") or "",
        "technique": cue,
    })

json.dump(out, open(os.path.join(OUT, "exercises.json"), "w",
                     encoding="utf-8"), ensure_ascii=False, indent=1)

# ---------------------------------------------------------------- hotspots
# Hotspots are produced by build_hotspots.py from the anatomy SVG leader
# lines (they must land exactly where the artwork points), so they are NOT
# regenerated here — this script must not clobber them.

print(f"muscles.json   : {len(muscles)}")
print(f"exercises.json : {len(out)}")
missing = [r["name"] for r in out if not r["name"] or r["name"] == r["nameEn"]]
print(f"untranslated names: {len(missing)}")
