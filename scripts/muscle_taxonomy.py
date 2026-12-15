"""Canonical muscle taxonomy for the Stronger app.

Maps the exercise dataset's free-text muscle names onto the anatomical
muscles highlighted on the Bougle anterior/posterior anatomy artwork.

Each entry:
    key       stable id used in the UI and the JSON payload
    zh        Chinese display name
    en        English display name (for matching / fallback)
    synonyms  dataset vocabulary that maps to this muscle
    view      which anatomy figure shows it: 'ant' | 'post' | 'both'
"""

# key, zh, en, view, synonyms
MUSCLES = [
    ("deltoids",   "三角肌",   "Deltoids",   "both",
     ["delts", "shoulders", "deltoids", "rear deltoids", "shoulder"]),
    ("pectorals",  "胸大肌",   "Pectorals",  "ant",
     ["pectorals", "chest", "upper chest", "pectoralis major",
      "pectoralis minor"]),
    ("biceps",     "肱二头肌", "Biceps",     "ant",
     ["biceps", "biceps brachii"]),
    ("triceps",    "肱三头肌", "Triceps",    "post",
     ["triceps", "triceps brachii"]),
    ("forearms",   "前臂肌群", "Forearms",   "ant",
     ["forearms", "forearm", "wrists", "wrist flexors", "wrist extensors",
      "grip muscles", "hands", "brachialis"]),
    ("abs",        "腹直肌",   "Rectus Abdominis", "ant",
     ["abs", "abdominals", "core", "lower abs", "obliques", "oblique"]),
    ("obliques",   "腹斜肌",   "Obliques",  "ant",
     ["obliques", "oblique", "core"]),
    ("lats",       "背阔肌",   "Latissimus Dorsi", "post",
     ["lats", "latissimus dorsi", "latissimus"]),
    ("traps",      "斜方肌",   "Trapezius",  "post",
     ["traps", "trapezius", "levator scapulae"]),
    ("rhomboids",  "菱形肌",   "Rhomboids",  "post",
     ["rhomboids"]),
    ("upper_back", "上背部",   "Upper Back", "post",
     ["upper back", "back", "lower back", "spine", "erector spinae"]),
    ("glutes",     "臀大肌",   "Glutes",     "post",
     ["glutes", "gluteus maximus", "glutes "]),
    ("hamstrings", "腘绳肌",   "Hamstrings", "post",
     ["hamstrings", "hamstring", "biceps femoris"]),
    ("quads",      "股四头肌", "Quadriceps", "ant",
     ["quads", "quadriceps", "quadriceps "]),
    ("adductors",  "内收肌",   "Adductors",  "ant",
     ["adductors", "adductor"]),
    ("abductors",  "外展肌",   "Abductors",  "post",
     ["abductors", "abductor", "gluteus medius"]),
    ("calves",     "小腿三头肌", "Calf",      "post",
     ["calves", "calf", "soleus", "gastrocnemius"]),
    ("serratus",   "前锯肌",   "Serratus Anterior", "ant",
     ["serratus anterior", "serratus"]),
    ("hip_flexors", "髋屈肌",  "Hip Flexors", "ant",
     ["hip flexors", "hip flexor", "psoas"]),
    ("rotator_cuff", "肩袖",   "Rotator Cuff", "post",
     ["rotator cuff"]),
    ("sternocleidomastoid", "胸锁乳突肌", "Sternocleidomastoid", "ant",
     ["sternocleidomastoid"]),
]

MUSCLE_INDEX = {m[0]: m for m in MUSCLES}

# reverse map: every synonym -> canonical key
SYNONYM_TO_KEY = {}
for key, zh, en, view, syns in MUSCLES:
    for s in syns:
        SYNONYM_TO_KEY[s.strip().lower()] = key
    SYNONYM_TO_KEY[zh] = key
    SYNONYM_TO_KEY[en.lower()] = key


def canonical(name):
    """Map any dataset muscle string to a canonical key, or None."""
    if not name:
        return None
    n = str(name).strip().lower()
    if n in SYNONYM_TO_KEY:
        return SYNONYM_TO_KEY[n]
    # try token-wise fallback: "quadriceps" -> quads
    for syn, key in SYNONYM_TO_KEY.items():
        if syn and syn in n:
            return key
    return None
